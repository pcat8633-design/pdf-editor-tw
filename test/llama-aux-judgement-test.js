/* #359 加速與 LoRA 以 llama.cpp 實際載入判斷為主 回歸測試。
   - 檔名無關鍵字但 llama.cpp 回報已載入，不誤報
   - 已選未載入提示停止重啟；查不到誠實無法確認
   - 下載前相容／不相容／無法確認標示（GGUF 檔頭）
   - 不自動配對、不預勾；英俄字典同步；同名下載不覆寫 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Aux = require('../src/aux-compat-core.js');
const MM = require('../src/model-manager.js');
const I18n = require('../src/i18n-core.js');
let n = 0;
const ok = (c, m) => { assert(c, m); n++; console.log('ok', m); };

/* ---- GGUF 檔頭產生器（測試用最小檔頭） ---- */
function gguf(metadata, tensors) {
  const chunks = [];
  const u32 = v => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; };
  const u64 = v => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); return b; };
  const str = s => { const b = Buffer.from(s, 'utf8'); return Buffer.concat([u64(b.length), b]); };
  const value = v => {
    if (typeof v === 'string') return Buffer.concat([u32(8), str(v)]);
    if (typeof v === 'number') return Buffer.concat([u32(4), u32(v)]);
    if (Array.isArray(v)) {
      const elem = typeof v[0] === 'string' ? 8 : 4;
      return Buffer.concat([u32(9), u32(elem), u64(v.length),
        ...v.map(x => elem === 8 ? str(x) : u32(x))]);
    }
    throw new Error('bad value');
  };
  const keys = Object.keys(metadata);
  chunks.push(Buffer.from('GGUF'), u32(3), u64(tensors.length), u64(keys.length));
  for (const k of keys) chunks.push(str(k), value(metadata[k]));
  for (const t of tensors) chunks.push(str(t), u32(1), u64(4), u32(0), u64(0));
  return Buffer.concat(chunks);
}
const tokens = Array.from({ length: 200 }, (_, i) => 'tok' + i);
const mainMeta = {
  'general.architecture': 'llama', 'general.name': 'main',
  'llama.block_count': 32,
  'tokenizer.ggml.model': 'llama-bpe',
  'tokenizer.ggml.bos_token_id': 1, 'tokenizer.ggml.eos_token_id': 2,
  'tokenizer.ggml.tokens': tokens
};
const mainHeader = Aux.parseGgufHeader(gguf(mainMeta,
  ['blk.0.attn_q.weight', 'blk.0.attn_v.weight', 'token_embd.weight']));
ok(mainHeader.ok && Aux.auxKindFromHeader(mainHeader) === 'main',
  '主模型檔頭解析');

const loraHeader = Aux.parseGgufHeader(gguf({
  'general.architecture': 'llama', 'general.type': 'adapter',
  'adapter.type': 'lora'
}, ['blk.0.attn_q.weight.lora_a', 'blk.0.attn_q.weight.lora_b']));
ok(Aux.auxKindFromHeader(loraHeader) === 'lora', '檔頭認得 LoRA（不看檔名）');
let compat = Aux.checkAuxCompat(mainHeader, loraHeader, 'lora');
ok(compat.status === 'unknown' && /未確認/.test(compat.reasons.join('')), '下載前只標未確認（llama.cpp 為準）：' + compat.reasons.join('；'));

const badLora = Aux.parseGgufHeader(gguf({
  'general.architecture': 'qwen2', 'general.type': 'adapter',
  'adapter.type': 'lora'
}, ['blk.0.attn_q.weight.lora_a']));
compat = Aux.checkAuxCompat(mainHeader, badLora, 'lora');
ok(compat.status === 'unknown', 'LoRA 架構不同也不預判不相容，交 llama.cpp');

const missingTensor = Aux.parseGgufHeader(gguf({
  'general.architecture': 'llama', 'general.type': 'adapter',
  'adapter.type': 'lora'
}, ['blk.9.attn_q.weight.lora_a']));
compat = Aux.checkAuxCompat(mainHeader, missingTensor, 'lora');
ok(compat.status === 'unknown', 'LoRA 目標張量缺失也不預判，交 llama.cpp');

const dflashHeader = Aux.parseGgufHeader(gguf({
  'general.architecture': 'dflash',
  'dflash.target_layer_ids': [0, 8, 31],
  'tokenizer.ggml.model': 'llama-bpe',
  'tokenizer.ggml.bos_token_id': 1, 'tokenizer.ggml.eos_token_id': 2,
  'tokenizer.ggml.tokens': tokens
}, ['blk.0.attn_q.weight']));
compat = Aux.checkAuxCompat(mainHeader, dflashHeader, 'dflash');
ok(compat.status === 'unknown', 'DFlash 下載前只標未確認');

const badDflash = Aux.parseGgufHeader(gguf({
  'general.architecture': 'dflash',
  'dflash.target_layer_ids': [0, 99],
  'tokenizer.ggml.model': 'llama-bpe',
  'tokenizer.ggml.bos_token_id': 1, 'tokenizer.ggml.eos_token_id': 2,
  'tokenizer.ggml.tokens': tokens
}, []));
compat = Aux.checkAuxCompat(mainHeader, badDflash, 'dflash');
ok(compat.status === 'unknown', 'DFlash 目標層超出也不預判，交 llama.cpp');

const vocabBad = Aux.parseGgufHeader(gguf({
  'general.architecture': 'dflash',
  'dflash.target_layer_ids': [0],
  'tokenizer.ggml.model': 'gpt2',
  'tokenizer.ggml.bos_token_id': 1, 'tokenizer.ggml.eos_token_id': 2,
  'tokenizer.ggml.tokens': tokens
}, []));
compat = Aux.checkAuxCompat(mainHeader, vocabBad, 'dflash');
ok(compat.status === 'unknown', '加速詞彙不同也不預判，交 llama.cpp');

/* wang 2026-12-28：gemma4-assistant 是 MTP 草稿架構，不是主模型，
   不可全標不相容；同家族相容、異家族才不相容。 */
const gemmaMain = Aux.parseGgufHeader(gguf({
  'general.architecture': 'gemma4', 'gemma4.block_count': 35,
  'tokenizer.ggml.model': 'gemma4',
  'tokenizer.ggml.bos_token_id': 2, 'tokenizer.ggml.eos_token_id': 1,
  'tokenizer.ggml.tokens': tokens
}, ['blk.0.attn_q.weight']));
const mtpAssistant = Aux.parseGgufHeader(gguf({
  'general.architecture': 'gemma4-assistant',
  'gemma4-assistant.block_count': 4,
  'tokenizer.ggml.bos_token_id': 2, 'tokenizer.ggml.eos_token_id': 1
}, ['nextn.pre_projection.weight']));
ok(Aux.auxKindFromHeader(mtpAssistant) === 'mtp',
  'gemma4-assistant 檔頭認得 MTP 草稿（不是主模型）');
compat = Aux.checkAuxCompat(gemmaMain, mtpAssistant, 'mtp');
ok(compat.status === 'unknown' && /同屬 gemma4 家族/.test(compat.reasons.join('')),
  'gemma4-assistant 配 gemma4 只標未確認不誤標不相容：' + compat.reasons.join('；'));
compat = Aux.checkAuxCompat(mainHeader, mtpAssistant, 'mtp');
ok(compat.status === 'unknown', 'gemma4-assistant 配異家族也不預判，交 llama.cpp');

const unknownHeader = Aux.parseGgufHeader(Buffer.from('not a gguf file at all......'));
compat = Aux.checkAuxCompat(mainHeader, unknownHeader, 'lora');
ok(compat.status === 'unknown', '檔頭讀不到標無法確認，不假裝相容');

const truncated = Aux.parseGgufHeader(
  gguf(mainMeta, []).subarray(0, 40));
ok(truncated.incomplete, '檔頭截斷標 incomplete（可再抓下一段）');

/* ---- llama.cpp 實際載入判斷 ---- */
let state = Aux.interpretAuxState({
  selected: { loraPath: 'C:/models/style-v2.gguf', draftPath: 'C:/models/speed.gguf' },
  running: true,
  probe: {
    loraAdapters: [{ id: 0, path: 'C:/models/style-v2.gguf', scale: 1 }],
    slots: [{ id: 0, speculative: true }],
    props: { modalities: { vision: true } }
  }
});
ok(state.lora.status === 'loaded',
  '檔名無 lora 關鍵字、llama.cpp 回報清單有它＝已載入，不誤報');
ok(state.accel.status === 'loaded', '/slots speculative＝加速已載入');

state = Aux.interpretAuxState({
  selected: { loraPath: 'C:/models/style-v2.gguf', draftPath: 'C:/models/speed.gguf' },
  running: true,
  probe: { loraAdapters: [], slots: [{ id: 0, speculative: false }], props: {} }
});
ok(state.lora.status === 'selected-not-loaded' &&
   /停止後重新啟動/.test(state.lora.reason),
  'LoRA 已選未載入提示重啟');
ok(state.accel.status === 'selected-not-loaded',
  '加速已選未載入提示重啟');

state = Aux.interpretAuxState({
  selected: { loraPath: 'C:/models/style-v2.gguf', draftPath: 'C:/models/speed.gguf' },
  running: true,
  probe: { loraAdapters: null, slots: [{ id: 0 }], props: null }
});
ok(state.lora.status === 'unknown' && state.accel.status === 'unknown',
  '端點查不到／無 speculative 欄位＝無法確認，不編造已載入');

state = Aux.interpretAuxState({
  selected: {}, running: true, probe: { loraAdapters: [], slots: [], props: {} }
});
ok(state.lora.status === 'not-selected' && state.accel.status === 'not-selected',
  '未選用不自動配對');

ok(/不支援/.test(Aux.classifyLlamaAuxError(
  'unknown model architecture: dflash2').reason),
  '錯誤分類：架構不支援');
ok(/詞彙/.test(Aux.classifyLlamaAuxError(
  'draft vocab mismatch with target').reason),
  '錯誤分類：詞彙不相容');

/* ---- 本機檔：檔名無關鍵字也帶入啟動參數 ---- */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aux359-'));
const mainPath = path.join(dir, 'main-model-Q4_K_M.gguf');
const loraPath = path.join(dir, 'style-v2.gguf');
const draftPath = path.join(dir, 'speed-up.gguf');
fs.writeFileSync(mainPath, gguf(mainMeta,
  ['blk.0.attn_q.weight', 'blk.0.attn_v.weight']));
fs.writeFileSync(loraPath, gguf({
  'general.architecture': 'llama', 'general.type': 'adapter',
  'adapter.type': 'lora'
}, ['blk.0.attn_q.weight.lora_a']));
fs.writeFileSync(draftPath, gguf({
  'general.architecture': 'dflash', 'dflash.target_layer_ids': [0, 8],
  'tokenizer.ggml.model': 'llama-bpe',
  'tokenizer.ggml.bos_token_id': 1, 'tokenizer.ggml.eos_token_id': 2,
  'tokenizer.ggml.tokens': tokens
}, []));
let built = MM.buildLlamaArgsWithNotes(mainPath, 8080, null,
  { device: 'cpu' }, draftPath, loraPath);
ok(built.args.includes('--lora') && built.args.includes('--model-draft'),
  '檔名無關鍵字、檔頭確認＝帶入 --lora 與 --model-draft');
/* 程式不預判跳過：檔頭看似主模型的加速檔也交 llama.cpp 載 */
const oddDraft = path.join(dir, 'mtp-odd.gguf');
fs.writeFileSync(oddDraft, gguf({ 'general.architecture': 'gemma4-assistant' }, []));
built = MM.buildLlamaArgsWithNotes(mainPath, 8080, null,
  { device: 'cpu' }, oddDraft, null);
ok(built.args.includes('--model-draft') && built.args.includes('draft-mtp'),
  'gemma4-assistant 不預判跳過，帶 draft-mtp 交 llama.cpp');
/* #404 wang 情境：mtp-Qwen 檔頭架構 qwen35（判 main）仍須 draft-mtp，
   不能誤用 draft-dflash 再報 DFlash 不相容 */
const qwenMtp = path.join(dir, 'mtp-Qwen3.8-27B-Q4_0.gguf');
fs.writeFileSync(qwenMtp, gguf({ 'general.architecture': 'qwen35' }, []));
built = MM.buildLlamaArgsWithNotes(mainPath, 8080, null,
  { device: 'cpu' }, qwenMtp, null);
ok(built.args.includes('draft-mtp') && !built.args.includes('draft-dflash'),
  '#404 mtp- 檔名優先於檔頭 main，spec-type=draft-mtp');
const AuxCompat = require('../src/aux-compat-core.js');
ok(AuxCompat.classifyLlamaAuxError(
  'loading draft model mtp-Qwen3.8-27B-Q4_0.gguf --spec-type draft-mtp')
  .reason.includes('MTP'), '#404 MTP 失敗不報成 DFlash');
built = MM.buildLlamaArgsWithNotes(mainPath, 8080, null,
  { device: 'cpu' }, null, null);
ok(!built.args.includes('--lora') && !built.args.includes('--model-draft'),
  '未挑選不自動配對、不自動套用');

const listed = MM.listLocalModels(dir);
const loraEntry = listed.find(m => m.name === 'style-v2.gguf');
ok(loraEntry && loraEntry.gguf && loraEntry.gguf.auxKind === 'lora',
  '已下載清單以檔頭標 LoRA（檔名無關鍵字）');

/* ---- 下載同名不覆寫（暫存轉正） ---- */
const dest = path.join(dir, 'same.gguf');
fs.writeFileSync(dest, '使用者原檔');
const part = dest + '.part';
fs.writeFileSync(part, '新下載內容');
const finalDest = MM.finalizePartFile(part, dest);
ok(fs.readFileSync(dest, 'utf8') === '使用者原檔',
  '同名轉正不覆寫既有檔案');
ok(finalDest !== dest && fs.readFileSync(finalDest, 'utf8') === '新下載內容',
  '同名自動改名：' + path.basename(finalDest));

/* ---- 介面：不預勾、相容標示、英俄 ---- */
const renderer = fs.readFileSync(
  path.join(__dirname, '..', 'src/renderer/model-manager.js'), 'utf8');
/* #332 整合後：確認框只顯示使用者已先勾選者並保留其勾選（chosen 來自
   known.auxFiles 使用者預選），推薦不自動預勾。 */
ok(!/data-aux-sup[^>]*checked/.test(renderer) &&
   !/recommended[^\n]*checked/.test(renderer) &&
   renderer.includes("chosen: !!((known && known.auxFiles)"),
  '補下載／下載確認不預勾（僅保留使用者預選）');
ok(renderer.includes('compatBadgeHtml') && renderer.includes('已選但未載入，請停止後重新啟動'),
  '介面有相容標示與已選未載入提示');
for (const key of ['未確認（啟動後以 llama.cpp 為準）',
    '相容性無法確認', '已載入（llama.cpp 回報）',
    '已選但未載入，請停止後重新啟動']) {
  ok(key in I18n.DICT.en && key in I18n.DICT.ru,
    '英俄字典同步：' + key);
}
const parity = fs.readFileSync(
  path.join(__dirname, '..', 'FEATURE_PARITY.md'), 'utf8');
ok(/加速.*LoRA|LoRA.*加速/.test(parity) && /部分完成|待.*實機/.test(parity),
  '功能對照表誠實標示');

fs.rmSync(dir, { recursive: true, force: true });
console.log('llama-aux-judgement 測試通過 ' + n + ' 項');
