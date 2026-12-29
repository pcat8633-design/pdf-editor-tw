/* #359 加速模型與 LoRA 以 llama.cpp 實際載入判斷為主（純邏輯）。
   原則（wang 2026-12-28）：三類輔助檔判斷一致——
   1) 啟動後以 llama.cpp 實際回報為準（LoRA 查 /lora-adapters、
      加速查 /slots 的 speculative、視覺查 /props modalities.vision），
      不再只看檔名關鍵字；查不到就誠實標「無法確認」，不編造。
   2) 下載前先對得上：讀主模型與輔助檔 GGUF 檔頭核相容性，
      標相容／不相容／無法確認＋原因；無法確認不假裝相容，
      不相容不擋死，使用者仍可自行勾選（標警告）。
   3) 使用者自行挑選：不自動配對、不預勾、不自動套用；
      加速 MTP 優先、DFlash 備選、二選一（介面層既有規則）。 */
(function (global) {
  'use strict';

  /* ---------- GGUF 檔頭解析 ----------
     只讀檔頭（metadata + tensor 名稱），不讀權重。
     buffer 不足時回 incomplete=true 與已讀到的 metadata，
     呼叫端可再抓下一段（HF 未下載檔只抓檔頭小段）。 */
  var GGUF_TYPES = { 0:1, 1:1, 2:2, 3:2, 4:4, 5:4, 6:4, 7:1, 10:8, 11:8, 12:8 };
  function parseGgufHeader(input) {
    var buf = input instanceof Uint8Array ? input : new Uint8Array(input || []);
    var out = { ok: false, incomplete: false, version: 0, metadata: {},
      tensors: [], tensorCount: 0, error: '' };
    if (buf.length < 24) { out.incomplete = true; out.error = '檔頭太短'; return out; }
    var dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    var magic = String.fromCharCode(buf[0], buf[1], buf[2], buf[3]);
    if (magic !== 'GGUF') { out.error = '不是 GGUF 檔（檔頭不符）'; return out; }
    var pos = 4;
    function need(n) { if (pos + n > buf.length) throw { incomplete: true }; }
    function u32() { need(4); var v = dv.getUint32(pos, true); pos += 4; return v; }
    function u64() {
      need(8);
      var lo = dv.getUint32(pos, true), hi = dv.getUint32(pos + 4, true);
      pos += 8;
      if (hi > 0x1fffff) throw { bad: '數值過大' };
      return hi * 4294967296 + lo;
    }
    function str() {
      var len = u64();
      if (len > 16 * 1024 * 1024) throw { bad: '字串過長' };
      need(len);
      var s = new TextDecoder('utf-8').decode(buf.subarray(pos, pos + len));
      pos += len;
      return s;
    }
    function scalar(type) {
      need(GGUF_TYPES[type] || 0);
      var v;
      switch (type) {
        case 0: v = dv.getUint8(pos); break;
        case 1: v = dv.getInt8(pos); break;
        case 2: v = dv.getUint16(pos, true); break;
        case 3: v = dv.getInt16(pos, true); break;
        case 4: v = dv.getUint32(pos, true); break;
        case 5: v = dv.getInt32(pos, true); break;
        case 6: v = dv.getFloat32(pos, true); break;
        case 7: v = dv.getUint8(pos) !== 0; break;
        case 10: case 11: v = u64(); return v;
        case 12: v = dv.getFloat64(pos, true); break;
        default: throw { bad: '未知 GGUF 型別 ' + type };
      }
      pos += GGUF_TYPES[type];
      return v;
    }
    function value(type, depth) {
      if (type === 8) return str();
      if (type === 9) {
        var elem = u32();
        var count = u64();
        if (count > 2000000) throw { bad: '陣列過大' };
        var arr = [];
        /* token 陣列可能很大：只保留前 300000 個文字供詞彙比對，
           其餘仍須跳過位元組才能繼續解析。 */
        for (var i = 0; i < count; i++) {
          var item = value(elem, (depth || 0) + 1);
          if (arr.length < 300000) arr.push(item);
        }
        arr._total = count;
        return arr;
      }
      return scalar(type);
    }
    try {
      out.version = u32();
      if (out.version < 2 || out.version > 3) {
        out.error = 'GGUF 版本 ' + out.version + ' 不支援檢查';
        return out;
      }
      out.tensorCount = u64();
      var kvCount = u64();
      if (out.tensorCount > 100000 || kvCount > 10000) {
        out.error = 'GGUF 檔頭數量異常';
        return out;
      }
      for (var i = 0; i < kvCount; i++) {
        var key = str();
        var type = u32();
        out.metadata[key] = value(type, 0);
      }
      for (var t = 0; t < out.tensorCount; t++) {
        var name = str();
        var dims = u32();
        if (dims > 8) throw { bad: 'tensor 維度異常' };
        for (var d = 0; d < dims; d++) u64();
        u32(); /* tensor type */
        u64(); /* offset */
        if (out.tensors.length < 20000) out.tensors.push(name);
      }
      out.ok = true;
      out.headerBytes = pos;
      return out;
    } catch (e) {
      if (e && e.incomplete) {
        out.incomplete = true;
        out.error = '檔頭未讀完整';
        /* 已讀到的 metadata 仍可用於分類（general.* 通常在前段） */
        out.partial = Object.keys(out.metadata).length > 0;
        return out;
      }
      out.error = 'GGUF 檔頭解析失敗：' + ((e && e.bad) || e);
      return out;
    }
  }

  function meta(header, key) {
    return header && header.metadata ? header.metadata[key] : undefined;
  }
  function archOf(header) {
    return String(meta(header, 'general.architecture') || '').toLowerCase();
  }
  /* 以檔頭判斷輔助檔種類（不看檔名）：
     lora / dflash / mtp-draft / mmproj / main / unknown */
  function auxKindFromHeader(header) {
    if (!header || (!header.ok && !header.partial)) return 'unknown';
    var type = String(meta(header, 'general.type') || '').toLowerCase();
    var adapter = String(meta(header, 'adapter.type') || '').toLowerCase();
    var arch = archOf(header);
    if (type === 'adapter' || adapter) return adapter === 'lora' ? 'lora' : 'adapter';
    if (/dflash/.test(arch)) return 'dflash';
    if (arch === 'clip' || type === 'mmproj' || /mmproj/.test(type)) return 'mmproj';
    if (/(^|[-_])mtp$/.test(arch) || /mtp[-_]draft|draft[-_]mtp/.test(arch))
      return 'mtp';
    /* Gemma 4 MTP 草稿架構名為 gemma4-assistant（assistant＝草稿頭，
       不是主模型）；llama.cpp 以 --spec-type draft-mtp 載入。 */
    if (/(^|[-_])assistant$/.test(arch)) return 'mtp';
    if (arch) return 'main';
    return 'unknown';
  }
  function headerSummary(header) {
    if (!header) return null;
    return {
      ok: !!header.ok, incomplete: !!header.incomplete,
      architecture: archOf(header),
      generalType: String(meta(header, 'general.type') || ''),
      adapterType: String(meta(header, 'adapter.type') || ''),
      auxKind: auxKindFromHeader(header),
      name: String(meta(header, 'general.name') || '')
    };
  }

  function blockCount(header) {
    var arch = archOf(header);
    var v = meta(header, arch + '.block_count');
    if (typeof v !== 'number') v = meta(header, 'general.block_count');
    return typeof v === 'number' && v > 0 ? v : null;
  }
  function vocabInfo(header) {
    var tokens = meta(header, 'tokenizer.ggml.tokens');
    var size = null;
    if (Array.isArray(tokens)) size = tokens._total || tokens.length;
    if (!size) {
      var arch = archOf(header);
      var v = meta(header, arch + '.vocab_size') ||
        meta(header, 'tokenizer.ggml.vocab_size');
      if (typeof v === 'number' && v > 0) size = v;
    }
    return {
      model: String(meta(header, 'tokenizer.ggml.model') || ''),
      bos: meta(header, 'tokenizer.ggml.bos_token_id'),
      eos: meta(header, 'tokenizer.ggml.eos_token_id'),
      size: size,
      tokens: Array.isArray(tokens) ? tokens : null
    };
  }
  /* 加速草稿與主模型詞彙相容（依 llama.cpp 推測解碼實際檢查方向）：
     詞彙類型、BOS/EOS、大小差 <=128、共同 token 文字。
     資料不足回 unknown，不假裝相容。 */
  function vocabCompat(main, aux) {
    var m = vocabInfo(main), a = vocabInfo(aux);
    var checks = [], unknown = [];
    if (m.model && a.model) {
      if (m.model !== a.model)
        return { status: 'incompatible',
          reason: '詞彙類型不同（主模型 ' + m.model + '／加速檔 ' + a.model + '）' };
      checks.push('詞彙類型相同');
    } else unknown.push('詞彙類型');
    if (typeof m.bos === 'number' && typeof a.bos === 'number') {
      if (m.bos !== a.bos)
        return { status: 'incompatible', reason: 'BOS token 不同' };
      checks.push('BOS 相同');
    } else unknown.push('BOS');
    if (typeof m.eos === 'number' && typeof a.eos === 'number') {
      if (m.eos !== a.eos)
        return { status: 'incompatible', reason: 'EOS token 不同' };
      checks.push('EOS 相同');
    } else unknown.push('EOS');
    if (m.size && a.size) {
      if (Math.abs(m.size - a.size) > 128)
        return { status: 'incompatible',
          reason: '詞彙大小差過大（主模型 ' + m.size + '／加速檔 ' + a.size + '）' };
      checks.push('詞彙大小接近');
    } else unknown.push('詞彙大小');
    if (m.tokens && a.tokens && m.tokens.length && a.tokens.length) {
      var set = new Set(m.tokens);
      var common = 0;
      for (var i = 0; i < a.tokens.length; i++)
        if (set.has(a.tokens[i])) common++;
      var ratio = common / Math.min(m.tokens.length, a.tokens.length);
      if (ratio < 0.9)
        return { status: 'incompatible',
          reason: '共同 token 太少（約 ' + Math.round(ratio * 100) + '%），詞彙不對應' };
      checks.push('共同 token 約 ' + Math.round(ratio * 100) + '%');
    } else unknown.push('共同 token');
    if (unknown.length)
      return { status: 'unknown',
        reason: '詞彙資料不足，無法確認（缺 ' + unknown.join('、') + '）' +
          (checks.length ? '；已確認 ' + checks.join('、') : '') };
    return { status: 'compatible', reason: checks.join('、') };
  }

  /* 下載前／選用前相容檢查。kindHint: lora|dflash|mtp|mmproj（檔名分類，
     僅作提示；檔頭種類優先）。回 {status, kind, reasons[]}，
     status: compatible | incompatible | unknown。 */
  function checkAuxCompatHeaderInfo(main, aux, kindHint) {
    var reasons = [];
    if (!aux || (!aux.ok && !aux.partial))
      return { status: 'unknown', kind: kindHint || 'unknown',
        reasons: ['輔助檔檔頭讀不到（' + ((aux && aux.error) || '未知') +
          '），無法確認相容性'] };
    if (!main || (!main.ok && !main.partial))
      return { status: 'unknown', kind: auxKindFromHeader(aux),
        reasons: ['主模型檔頭讀不到，無法確認相容性'] };
    var kind = auxKindFromHeader(aux);
    if (kind === 'unknown') kind = kindHint || 'unknown';
    var mainArch = archOf(main), auxArch = archOf(aux);

    if (kind === 'lora' || kind === 'adapter') {
      var type = String(meta(aux, 'general.type') || '').toLowerCase();
      var adapter = String(meta(aux, 'adapter.type') || '').toLowerCase();
      if (type && type !== 'adapter')
        return { status: 'incompatible', kind: kind,
          reasons: ['不是 LoRA 適配器（general.type=' + type + '）'] };
      if (adapter && adapter !== 'lora')
        return { status: 'incompatible', kind: kind,
          reasons: ['適配器類型不是 LoRA（adapter.type=' + adapter + '）'] };
      if (!type || !adapter)
        return { status: 'unknown', kind: kind,
          reasons: ['檔頭缺 general.type／adapter.type，無法確認是不是 LoRA'] };
      reasons.push('檔頭確認為 LoRA 適配器');
      if (auxArch && mainArch) {
        if (auxArch !== mainArch)
          return { status: 'incompatible', kind: kind,
            reasons: reasons.concat(['架構與主模型不同（LoRA ' + auxArch +
              '／主模型 ' + mainArch + '）']) };
        reasons.push('架構與主模型相同（' + mainArch + '）');
      } else {
        return { status: 'unknown', kind: kind,
          reasons: reasons.concat(['檔頭缺架構資訊，無法確認與主模型對應']) };
      }
      if (aux.ok && main.ok && aux.tensors.length && main.tensors.length) {
        var mainTensors = new Set(main.tensors);
        var targets = aux.tensors.map(function (n) {
          return n.replace(/\.(lora_a|lora_b|lora_embedding_a|lora_embedding_b)$/i, '');
        }).filter(function (n, i, arr) { return arr.indexOf(n) === i; });
        var missing = targets.filter(function (n) { return !mainTensors.has(n); });
        if (missing.length)
          return { status: 'incompatible', kind: kind,
            reasons: reasons.concat(['LoRA 目標張量在主模型找不到（例如 ' +
              missing[0] + '）']) };
        reasons.push('LoRA 目標張量都存在於主模型');
      } else {
        return { status: 'unknown', kind: kind,
          reasons: reasons.concat(['檔頭未讀完整，無法確認 LoRA 目標張量']) };
      }
      return { status: 'compatible', kind: kind, reasons: reasons };
    }

    if (kind === 'dflash') {
      if (!/dflash/.test(auxArch))
        return { status: 'unknown', kind: kind,
          reasons: ['檔頭架構不是 dflash（' + (auxArch || '未標示') +
            '），無法確認是 DFlash 加速檔'] };
      reasons.push('檔頭確認為 DFlash 架構');
      var layers = null;
      Object.keys(aux.metadata || {}).forEach(function (k) {
        if (/dflash/i.test(k) && /(target.*layer|layer.*ids?)/i.test(k) &&
            Array.isArray(aux.metadata[k])) layers = aux.metadata[k];
      });
      var blocks = blockCount(main);
      if (layers && layers.length && blocks) {
        var maxLayer = Math.max.apply(null, layers.filter(function (x) {
          return typeof x === 'number';
        }));
        if (!(maxLayer < blocks))
          return { status: 'incompatible', kind: kind,
            reasons: reasons.concat(['DFlash 目標層 ' + maxLayer +
              ' 超出主模型層數 ' + blocks]) };
        reasons.push('DFlash 目標層在主模型層數內');
      } else if (layers && layers.length && !blocks) {
        return { status: 'unknown', kind: kind,
          reasons: reasons.concat(['主模型層數未知，無法確認 DFlash 目標層範圍']) };
      }
      var vc1 = vocabCompat(main, aux);
      if (vc1.status !== 'compatible')
        return { status: vc1.status, kind: kind,
          reasons: reasons.concat([vc1.reason]) };
      reasons.push(vc1.reason);
      if (!layers)
        return { status: 'unknown', kind: kind,
          reasons: reasons.concat(['檔頭無 DFlash 目標層資訊，無法完全確認']) };
      return { status: 'compatible', kind: kind, reasons: reasons };
    }

    if (kind === 'mtp') {
      reasons.push('檔頭確認為 MTP 草稿架構（' + auxArch + '）');
      /* gemma4-assistant 專配 gemma4 主模型；家族對不上才是不相容，
         對得上時詞彙資料不足也不誤標不相容（最終以 llama.cpp 載入為準）。 */
      var fam = auxArch.replace(/[-_]assistant$/, '');
      if (fam !== auxArch && mainArch) {
        if (mainArch !== fam)
          return { status: 'incompatible', kind: kind,
            reasons: reasons.concat(['MTP 草稿屬於 ' + fam +
              ' 家族，與主模型架構 ' + mainArch + ' 不同']) };
        reasons.push('與主模型同屬 ' + fam + ' 家族');
      }
      var vc2 = vocabCompat(main, aux);
      if (vc2.status === 'unknown' && fam !== auxArch && mainArch === fam)
        return { status: 'compatible', kind: kind,
          reasons: reasons.concat(['可下載選用，實際載入以 llama.cpp 回報為準']) };
      return { status: vc2.status, kind: kind,
        reasons: reasons.concat([vc2.reason]) };
    }

    if (kind === 'mmproj') {
      /* mmproj 與主模型的配對 llama.cpp 啟動時才驗證投影維度；
         檔頭只能確認它是視覺投影檔，不能證明配對正確。 */
      return { status: 'unknown', kind: kind,
        reasons: ['檔頭確認為視覺 mmproj；與主模型是否配對要 llama.cpp ' +
          '啟動載入才知道（/props modalities.vision），下載前無法完全確認'] };
    }

    if (kind === 'main')
      return { status: 'incompatible', kind: kind,
        reasons: ['檔頭顯示這是主模型（架構 ' + (auxArch || '未標示') +
          '），不是輔助檔'] };
    return { status: 'unknown', kind: kind,
      reasons: ['檔頭無法判斷輔助檔種類，無法確認相容性'] };
  }

  /* wang 2026-12-28 原則：以 llama.cpp 實際載入訊息為主，程式不預判。
     下載前／啟動前一律只標「未確認」，檔頭資訊僅供參考（reasons），
     不標相容／不相容、更不因此跳過使用者選的輔助檔；
     成功失敗由啟動後 llama.cpp log／/props／/slots／/lora-adapters 顯示。 */
  function checkAuxCompat(main, aux, kindHint) {
    var info = checkAuxCompatHeaderInfo(main, aux, kindHint);
    return { status: 'unknown', kind: info.kind,
      reasons: (info.reasons || []).concat(
        ['未確認：實際能否載入以 llama.cpp 啟動結果為準']) };
  }

  /* ---------- llama.cpp 實際載入判斷 ---------- */
  function baseName(p) {
    return String(p || '').replace(/\\/g, '/').split('/').pop();
  }
  function sameFile(a, b) {
    if (!a || !b) return false;
    var na = String(a).replace(/\\/g, '/').toLowerCase();
    var nb = String(b).replace(/\\/g, '/').toLowerCase();
    return na === nb || baseName(na) === baseName(nb);
  }
  /* /lora-adapters 回傳：陣列，元素可能是 {id,path,scale} 或字串。
     回 null = 端點查不到（無法確認）；陣列 = llama.cpp 實際載入清單。 */
  function loraLoadedFromAdapters(adapters, selectedPath) {
    if (!Array.isArray(adapters)) return null;
    if (!selectedPath) return adapters.length > 0;
    return adapters.some(function (a) {
      var p = typeof a === 'string' ? a : (a && (a.path || a.name || a.file));
      return sameFile(p, selectedPath);
    });
  }
  /* /slots：找 speculative 欄位。回 true=有推測解碼在跑、
     false=欄位明確為空/false、null=回傳沒有此欄位（無法確認）。 */
  function speculativeFromSlots(slots) {
    if (!Array.isArray(slots) || !slots.length) return null;
    var seen = false, active = false;
    function scan(obj, depth) {
      if (!obj || typeof obj !== 'object' || depth > 4) return;
      Object.keys(obj).forEach(function (k) {
        var v = obj[k];
        if (/^speculative$|^spec_type$|^speculative_type$/i.test(k)) {
          seen = true;
          if (v === true || (typeof v === 'string' && v && v !== 'none') ||
              (v && typeof v === 'object' && Object.keys(v).length))
            active = true;
        } else if (v && typeof v === 'object') scan(v, depth + 1);
      });
    }
    slots.forEach(function (s) { scan(s, 0); });
    if (active) return true;
    return seen ? false : null;
  }
  function visionFromProps(props) {
    if (!props || typeof props !== 'object') return null;
    var m = props.modalities || (props.default_generation_settings &&
      props.default_generation_settings.modalities);
    if (m && typeof m.vision === 'boolean') return m.vision;
    return null;
  }

  /* 載入失敗依 llama.cpp 錯誤分類真因，不誤報。 */
  function classifyLlamaAuxError(logText) {
    var t = String(logText || '');
    var rules = [
      [/unknown model architecture|unsupported.*architecture|architecture.*not supported/i,
        'unsupported-arch', '內建 llama.cpp 不支援這個輔助檔的架構'],
      [/vocab.*(mismatch|incompatible|different)|tokenizer.*(mismatch|incompatible)|bos.*eos|eos.*bos/i,
        'vocab-mismatch', '加速檔詞彙與主模型不相容'],
      [/lora.*(not found|missing|tensor)|adapter.*(tensor|not found)|failed to load lora/i,
        'lora-incompatible', 'LoRA 與主模型不相容（目標張量對不上）'],
      [/not a lora|adapter\.type|general\.type.*adapter/i,
        'not-lora', '選到的檔案不是 LoRA 適配器'],
      [/draft-mtp|(^|[/\\_-])mtp[-_]/i,
        'mtp-incompatible', 'MTP 加速檔與主模型不相容（架構或詞彙對不上）'],
      [/dflash|target layer|layer.*out of/i,
        'dflash-incompatible', 'DFlash 加速檔與主模型不相容（目標層或架構對不上）'],
      [/mmproj|clip|projector|vision/i,
        'mmproj-incompatible', '視覺 mmproj 與主模型不相容'],
      [/out of memory|failed to allocate|cuda.*memory|vulkan.*memory/i,
        'oom', '記憶體不足，輔助檔載入失敗'],
      [/invalid magic|not a gguf|failed to load model|error loading model|corrupt|unexpected end/i,
        'file-invalid', '輔助檔損壞或不是有效的 GGUF 檔']
    ];
    for (var i = 0; i < rules.length; i++)
      if (rules[i][0].test(t))
        return { category: rules[i][1], reason: rules[i][2] };
    return { category: 'unknown',
      reason: 'llama.cpp 載入失敗，原因無法從輸出確認' };
  }

  /* 綜合狀態：selected = 使用者已選路徑（或 '__builtin__'），
     running = llama-server 是否運行中，probe = {loraAdapters, slots, props}
     （查不到為 null），fallback = 啟動退回說明（已停用該輔助檔）。
     回每類 {status, name, reason}：
     loaded 已載入（llama.cpp 回報）／selected-not-loaded 已選未載入請重啟／
     incompatible 不相容／unknown 無法確認／not-selected 未選用。 */
  function interpretAuxState(input) {
    input = input || {};
    var sel = input.selected || {};
    var probe = input.probe || {};
    var running = !!input.running;
    var fallback = input.fallback || {};
    function one(kind, selectedPath, loaded, loadedReason) {
      var name = selectedPath && selectedPath !== '__builtin__'
        ? baseName(selectedPath) : (selectedPath === '__builtin__' ? '內建 MTP' : '');
      if (!selectedPath)
        return { status: 'not-selected', name: '', reason: '未選用' };
      if (fallback[kind])
        return { status: 'incompatible', name: name,
          reason: fallback[kind] };
      if (!running)
        return { status: 'selected-not-loaded', name: name,
          reason: '已選用，尚未啟動；啟動模型後才會載入' };
      if (loaded === true)
        return { status: 'loaded', name: name, reason: loadedReason };
      if (loaded === false)
        return { status: 'selected-not-loaded', name: name,
          reason: '已選用但目前運行未載入，請停止後重新啟動模型' };
      return { status: 'unknown', name: name,
        reason: 'llama.cpp 未回報此輔助檔狀態，無法確認是否已載入' };
    }
    var loraLoaded = running
      ? loraLoadedFromAdapters(probe.loraAdapters, sel.loraPath) : null;
    var accelLoaded = running ? speculativeFromSlots(probe.slots) : null;
    var visionLoaded = running ? visionFromProps(probe.props) : null;
    return {
      vision: one('vision', sel.mmprojPath, visionLoaded,
        'llama.cpp 回報視覺已載入（modalities.vision）'),
      accel: one('accel', sel.draftPath, accelLoaded,
        'llama.cpp 回報推測解碼加速已載入（/slots speculative）'),
      lora: one('lora', sel.loraPath, loraLoaded,
        'llama.cpp 回報 LoRA 已載入（/lora-adapters）')
    };
  }

  var api = {
    parseGgufHeader: parseGgufHeader,
    auxKindFromHeader: auxKindFromHeader,
    headerSummary: headerSummary,
    checkAuxCompat: checkAuxCompat,
    vocabCompat: vocabCompat,
    loraLoadedFromAdapters: loraLoadedFromAdapters,
    speculativeFromSlots: speculativeFromSlots,
    visionFromProps: visionFromProps,
    classifyLlamaAuxError: classifyLlamaAuxError,
    interpretAuxState: interpretAuxState,
    baseName: baseName
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.AuxCompatCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
