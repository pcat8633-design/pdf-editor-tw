/* 繁中 PDF 編輯器 #55 AI Agent 操作 PDF（第一期＋第二期翻譯取代）純邏輯核心。
   模型只產生 JSON 動作計畫；本檔負責白名單 schema 嚴格驗證，
   未知動作/欄位、型別錯誤、超出範圍一律拒絕，絕不執行模型給的程式碼。
   執行與預覽 UI 在 src/renderer/agent.js。 */
(function (global) {
  'use strict';
  var MAX_ACTIONS = 50;
  /* 白名單：action -> {fields:{name:[type,required]}, mutating, label} */
  var ACTIONS = {
    query:        { label: '查詢文件', mutating: false,
      fields: { page: ['page', false], question: ['text', false] } },
    search:       { label: '搜尋文字', mutating: false,
      fields: { query: ['text', true], keywords: ['keywords', false] } },
    goto_page:    { label: '跳到頁面', mutating: false,
      fields: { page: ['page', true] } },
    add_note:     { label: '加便箋註解', mutating: true,
      fields: { page: ['page', true], text: ['text', true],
        x: ['coord', false], y: ['coord', false], color: ['color', false] } },
    add_annotation: { label: '加文字註解', mutating: true,
      fields: { page: ['page', true], text: ['text', true],
        x: ['coord', false], y: ['coord', false], color: ['color', false] } },
    add_highlight: { label: '螢光標記文字', mutating: true,
      fields: { page: ['page', false], query: ['text', true],
        keywords: ['keywords', false], color: ['color', false] } },
    add_bookmark: { label: '加書籤', mutating: true,
      fields: { page: ['page', true], title: ['text', true],
        depth: ['depth', false] } }
  };
  function isPlainObject(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v);
  }
  function checkField(type, v, pageCount) {
    if (type === 'page')
      return Number.isInteger(v) && v >= 1 && v <= pageCount
        ? null : '頁碼須為 1–' + pageCount + ' 的整數';
    if (type === 'text')
      return typeof v === 'string' && v.trim().length >= 1 && v.length <= 2000
        ? null : '文字須為 1–2000 字字串';
    if (type === 'coord')
      return typeof v === 'number' && isFinite(v) && v >= 0 && v <= 5000
        ? null : '座標須為 0–5000 數字';
    if (type === 'color')
      return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)
        ? null : '顏色須為 #rrggbb';
    if (type === 'keywords')
      return Array.isArray(v) && v.length >= 1 && v.length <= 8 &&
        v.every(function (k) { return typeof k === 'string' &&
          k.trim().length >= 1 && k.length <= 100; })
        ? null : 'keywords 須為 1–8 個關鍵字字串陣列';
    if (type === 'depth')
      return Number.isInteger(v) && v >= 0 && v <= 5
        ? null : '書籤層級須為 0–5 整數';
    return '未知欄位型別';
  }
  /* 驗證計畫；回 {ok, errors:[], actions:[正規化後]}。任一錯誤整批拒絕。 */
  function validatePlan(plan, opts) {
    var pageCount = (opts && opts.pageCount) || 0;
    var errors = [];
    if (!isPlainObject(plan)) return { ok: false, errors: ['計畫須為 JSON 物件'], actions: [] };
    Object.keys(plan).forEach(function (k) {
      if (k !== 'actions' && k !== 'summary') errors.push('未知頂層欄位：' + k);
    });
    if (plan.summary != null &&
        (typeof plan.summary !== 'string' || plan.summary.length > 500))
      errors.push('summary 須為 500 字內字串');
    if (!Array.isArray(plan.actions) || !plan.actions.length)
      errors.push('actions 須為非空陣列');
    else if (plan.actions.length > MAX_ACTIONS)
      errors.push('actions 最多 ' + MAX_ACTIONS + ' 項');
    var actions = [];
    (Array.isArray(plan.actions) ? plan.actions : []).forEach(function (a, i) {
      var at = '第 ' + (i + 1) + ' 項';
      if (!isPlainObject(a) || typeof a.action !== 'string' || !ACTIONS[a.action]) {
        errors.push(at + '：未知動作 ' + JSON.stringify(a && a.action)); return;
      }
      var spec = ACTIONS[a.action], out = { action: a.action }, bad = false;
      Object.keys(a).forEach(function (k) {
        if (k === 'action') return;
        if (!spec.fields[k]) { errors.push(at + '（' + a.action + '）：未知欄位 ' + k); bad = true; }
      });
      Object.keys(spec.fields).forEach(function (k) {
        var type = spec.fields[k][0], required = spec.fields[k][1];
        if (a[k] == null) {
          if (required) { errors.push(at + '（' + a.action + '）：缺必填欄位 ' + k); bad = true; }
          return;
        }
        var err = checkField(type, a[k], pageCount);
        if (err) { errors.push(at + '（' + a.action + '）欄位 ' + k + '：' + err); bad = true; }
        else out[k] = type === 'text' ? a[k].trim()
          : type === 'keywords'
            ? a[k].map(function (x) { return x.trim(); })
                .filter(function (x, i, arr) { return arr.indexOf(x) === i; })
            : a[k];
      });
      if (!bad) actions.push(out);
    });
    /* AI 書籤預覽正規化（wang：名稱/頁數/階層要看得清、可修正）：
       名稱壓空白；depth 缺省=0；階層不可跳級（第一項至多第 1 層，
       之後至多比前一個書籤深一層），避免孤兒階層與大綱壞掉。
       預覽顯示與執行都用正規化後的值，所見即所得。 */
    var prevBmDepth = -1;
    actions.forEach(function (a) {
      if (a.action !== 'add_bookmark') return;
      a.title = String(a.title || '').replace(/\s+/g, ' ').trim();
      a.depth = Math.max(0, Math.min(a.depth || 0, prevBmDepth + 1));
      prevBmDepth = a.depth;
    });
    return { ok: !errors.length, errors: errors,
      actions: errors.length ? [] : actions,
      summary: typeof plan.summary === 'string' ? plan.summary : '' };
  }
  /* 從模型回覆擷取 JSON（容許 ```json 圍欄與前後說明文字） */
  function parsePlan(text) {
    var s = String(text || '');
    var m = s.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (m) s = m[1];
    var start = s.indexOf('{'), end = s.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error('回覆中找不到 JSON 計畫');
    return JSON.parse(s.slice(start, end + 1));
  }
  /* 本機規則容錯計畫：模型回覆異常/undefined 時，常見三句指令仍可產生清單
     （跳頁/搜尋/螢光標記），白話說明，不讓使用者卡在 undefined。 */
  function localPlan(instruction, pageCount) {
    var s = String(instruction || '').trim();
    var actions = [];
    var pageM = s.match(/第\s*(\d+)\s*頁/);
    var page = pageM ? Math.max(1, Math.min(pageCount || 1, Number(pageM[1]))) : null;
    var quoted = s.match(/[「『"]([^」』"]+)[」』"]/);
    var kw = quoted ? quoted[1].trim() : '';
    if (!kw) {
      var m = s.match(/(?:把|將)(.+?)(?:的地方|的文字|都|全部|螢光|標記|高亮)/);
      if (m) kw = m[1].trim();
    }
    if (!kw) {
      var m2 = s.match(/(?:搜尋|尋找|找)(.+?)(?:並|，|。|$)/);
      if (m2) kw = m2[1].trim().replace(/的地方$/, '');
    }
    if (/螢光|高亮|標記|highlight|higlight/i.test(s) && kw)
      actions.push({ action: 'add_highlight', query: kw });
    else if (/搜尋|尋找|找/.test(s) && kw)
      actions.push({ action: 'search', query: kw });
    if (/跳到|前往|去第|翻到/.test(s) && page)
      actions.push({ action: 'goto_page', page: page });
    if (!actions.length) return null;
    return { summary: '模型回覆異常，已用本機規則產生清單，請確認後執行。', actions: actions };
  }
  function fuzzyNote(a) {
    return a.keywords && a.keywords.length
      ? '（模糊關鍵字，找不到會自動放寬：' + a.keywords.join('、') + '）'
      : '（模糊關鍵字，找不到會自動放寬）';
  }
  function describeAction(a) {
    var p = a.page ? '第 ' + a.page + ' 頁' : '';
    switch (a.action) {
      case 'query': return '查詢' + (p || '文件') + (a.question ? '：' + a.question : '');
      case 'search': return '搜尋「' + a.query + '」' + fuzzyNote(a);
      case 'goto_page': return '跳到' + p;
      case 'add_note': return p + '加便箋：' + a.text;
      case 'add_annotation': return p + '加文字註解：' + a.text;
      case 'add_highlight': return (p || '全文件') + '螢光標記「' + a.query + '」' + fuzzyNote(a);
      case 'add_bookmark': return '加書籤「' + a.title + '」— ' + p +
        '，階層：第 ' + ((a.depth || 0) + 1) + ' 層';
      default: return a.action;
    }
  }
  function schemaText(pageCount) {
    return [
      '可用動作（只能用這些，欄位不可多加）：',
      '- {"action":"query","page":頁碼(選填),"question":"問題(選填)"} 唯讀查詢',
      '- {"action":"search","query":"關鍵字","keywords":["同義/近似關鍵字"]} 全文件模糊搜尋',
      '- {"action":"goto_page","page":頁碼} 跳頁',
      '- {"action":"add_note","page":頁碼,"text":"便箋內容"}',
      '- {"action":"add_annotation","page":頁碼,"text":"註解文字"}',
      '- {"action":"add_highlight","query":"要標記的關鍵字","keywords":["同義/近似關鍵字"],"page":頁碼(選填，省略=全文件)}',
      '- {"action":"add_bookmark","page":頁碼,"title":"書籤名稱","depth":0}',
      '書籤 depth 是階層：0=第 1 層（章）、1=第 2 層（節）、2=第 3 層；' +
        '子書籤緊接在父書籤後面，階層一次最多深一層，名稱用章節標題原文。',
      '使用者沒有指定頁碼時，add_highlight 不要填 page（全文件標記），' +
        '不要自己猜第 1 頁或目前頁；只有使用者明說某頁才填 page。' +
      '搜尋/螢光標記支援模糊關鍵字：使用者用詞不精準也沒關係，query 放使用者原詞，' +
        'keywords 放 2–6 個同義詞、近義詞、中英對照或文件裡可能出現的原文寫法；' +
        '執行時精確找不到會自動依序放寬（同義→部分→近似）並明說用了哪個詞。',
      '頁碼為 1–' + pageCount + ' 整數（使用者看到的頁碼）。最多 ' + MAX_ACTIONS + ' 項。'
    ].join('\n');
  }
  function buildMessages(instruction, docInfo) {
    var system = '你是 PDF 編輯器的 AI Agent。依使用者指令與文件內容，' +
      '只輸出一個 JSON 物件：{"summary":"一句話說明","actions":[...]}，' +
      '不要輸出任何其他文字、不要寫程式碼。\n' + schemaText(docInfo.pageCount);
    var user = '文件：' + (docInfo.name || '未命名') + '，共 ' +
      docInfo.pageCount + ' 頁，目前在第 ' + docInfo.currentPage + ' 頁。\n' +
      (docInfo.context ? '文件內容（節錄）：\n' + docInfo.context + '\n\n' : '') +
      '指令：' + instruction;
    return [{ role: 'system', content: system }, { role: 'user', content: user }];
  }
  function repairMessages(messages, badReply, errors) {
    return messages.concat([
      { role: 'assistant', content: String(badReply || '').slice(0, 4000) },
      { role: 'user', content: '上面的計畫未通過驗證：' + errors.join('；') +
        '。請只輸出修正後的 JSON 物件，不要其他文字。' }
    ]);
  }

  /* ---------- 模糊關鍵字（wang：太精準常常失敗） ----------
     搜尋/螢光標記不再只做精確比對：精確找不到時自動依序放寬
     同義/近義（含中英對照）→ 部分關鍵字 → 近似（容錯一兩個字），
     並回報實際用了哪個詞、哪一級，執行訊息明說，不假裝精確命中。
     純邏輯，renderer 以回傳的原文 start/end 對回文字項目座標。 */
  var SYNONYM_GROUPS = [
    ['保固', '保修', '保證', '質保', 'warranty', 'guarantee'],
    ['警告', '警示', '警戒', 'warning', 'caution'],
    ['注意', '留意', '注意事項', 'note', 'notice', 'attention'],
    ['危險', 'danger', 'hazard'],
    ['螺旋槳', '槳葉', '螺旋桨', 'propeller', 'props'],
    ['電池', '電瓶', 'battery'],
    ['充電', '充放電', 'charging', 'charge'],
    ['安全', 'safety', 'security'],
    ['維修', '修理', '修復', 'repair', 'maintenance'],
    ['故障', '錯誤', '異常', 'error', 'fault', 'failure'],
    ['更新', '升級', 'update', 'upgrade'],
    ['安裝', '裝設', 'install', 'installation'],
    ['設定', '設置', 'settings', 'setting', 'setup', 'configuration'],
    ['檔案', '文件', 'file', 'document'],
    ['金額', '價錢', '價格', '費用', 'price', 'cost', 'amount'],
    ['合約', '合同', '契約', 'contract', 'agreement'],
    ['條款', '條文', 'terms', 'clause'],
    ['手冊', '說明書', '使用手冊', '操作手冊', 'manual', 'guide'],
    ['無人機', '空拍機', '无人机', 'drone', 'uav', 'aircraft'],
    ['飛行', '飛航', 'flight', 'flying'],
    ['起飛', 'takeoff', 'take-off'],
    ['降落', '著陸', '着陆', 'landing', 'land'],
    ['遙控器', '控制器', '遥控器', 'controller', 'remote'],
    ['相機', '攝影機', '相机', 'camera'],
    ['影像', '視頻', '影片', 'video'],
    ['照片', '圖片', '圖像', 'photo', 'image', 'picture'],
    ['備份', '备份', 'backup'],
    ['密碼', '密码', 'password'],
    ['登入', '登錄', '登录', 'login', 'sign in'],
    ['下載', '下载', 'download'],
    ['上傳', '上传', 'upload'],
    ['列印', '打印', 'print', 'printing'],
    ['掃描', '扫描', 'scan', 'scanning'],
    ['簽名', '簽署', '签名', 'signature', 'sign'],
    ['註解', '批註', '注解', 'comment', 'annotation'],
    ['書籤', '书签', 'bookmark'],
    ['頁面', '页面', 'page'],
    ['操作', '使用', 'operation', 'operate'],
    ['規格', '規格表', 'specification', 'specs', 'spec'],
    ['重量', 'weight'],
    ['尺寸', '大小', 'dimension', 'size'],
    ['溫度', '温度', 'temperature'],
    ['保養', '保养', '維護', '维护'],
    ['更換', '替換', '更换', 'replace', 'replacement'],
    ['檢查', '檢驗', '检查', 'check', 'inspection', 'inspect'],
    ['校準', '校正', '校准', 'calibration', 'calibrate'],
    ['定位', 'gps', 'positioning'],
    ['訊號', '信號', '信号', 'signal'],
    ['遙控', '遥控'],
    ['馬達', '電機', '电机', 'motor'],
    ['感測器', '傳感器', '传感器', 'sensor'],
    ['韌體', '固件', 'firmware'],
    ['軟體', '軟件', '软件', 'software'],
    ['硬體', '硬件', 'hardware'],
    ['客戶', '顧客', '客户', 'customer', 'client'],
    ['公司', 'company'],
    ['日期', 'date'],
    ['地址', 'address'],
    ['電話', '电话', 'phone', 'telephone'],
    ['信箱', '郵箱', '邮箱', 'email', 'e-mail'],
    ['總計', '合計', '总计', '合计', 'total'],
    ['數量', '数目', '数量', 'quantity', 'qty'],
    ['項目', '项目', 'item'],
    ['說明', '说明', 'description'],
    ['步驟', '步序', '步骤', 'step', 'steps'],
    ['方法', '方式', 'method'],
    ['問題', '疑问', '问题', 'question', 'issue', 'problem'],
    ['解決', '处理', '解決方法', 'solution'],
    ['開始', '啟動', '开始', '启动', 'start'],
    ['停止', '結束', '结束', 'stop', 'end'],
    ['取消', 'cancel'],
    ['確認', '確定', '确认', '确定', 'confirm'],
    ['儲存', '存檔', '保存', 'save'],
    ['開啟', '打開', '打开', 'open'],
    ['關閉', '关闭', 'close']
  ];
  /* 繁簡/異體字正規化（只收常見字，避免誤併不同詞） */
  var CHAR_NORM = {
    '臺': '台', '裡': '里', '麼': '么', '這': '这', '個': '个', '們': '们',
    '國': '国', '語': '语', '說': '说', '話': '话', '電': '电', '腦': '脑',
    '機': '机', '圖': '图', '書': '书', '頁': '页', '檔': '档', '軟': '软',
    '體': '体', '點': '点', '選': '选', '擇': '择', '開': '开', '關': '关',
    '閉': '闭', '啟': '启', '動': '动', '運': '运', '轉': '转', '輸': '输',
    '入': '入', '資': '资', '訊': '讯', '網': '网', '絡': '络', '連': '连',
    '線': '线', '無': '无', '應': '应', '該': '该', '還': '还',
    '進': '进', '過': '过', '來': '来', '時': '时', '間': '间', '長': '长',
    '門': '门', '問': '问', '題': '题', '實': '实', '際': '际', '現': '现',
    '場': '场', '產': '产', '業': '业', '務': '务', '員': '员', '會': '会',
    '議': '议', '決': '决', '認': '认', '識': '识', '證': '证',
    '據': '据', '數': '数', '計': '计', '算': '算', '測': '测',
    '試': '试', '驗': '验', '檢': '检', '查': '查', '審': '审', '核': '核',
    '簽': '签', '署': '署', '條': '条', '約': '约', '價': '价', '錢': '钱',
    '費': '费', '額': '额', '總': '总', '單': '单', '雙': '双',
    '對': '对', '顯': '显', '示': '示', '隱': '隐', '藏': '藏',
    '刪': '删', '除': '除', '增': '增', '減': '减', '複': '复', '製': '制',
    '貼': '贴', '剪': '剪', '編': '编', '輯': '辑', '歷': '历', '史': '史',
    '紀': '纪', '錄': '录', '備': '备', '註': '注', '釋': '释', '譯': '译',
    '翻': '翻', '簡': '简', '繁': '繁', '灣': '湾', '區': '区',
    '縣': '县', '鄉': '乡', '鎮': '镇', '號': '号', '樓': '楼', '層': '层'
  };
  function normChar(ch) { return CHAR_NORM[ch] || ch; }
  /* 正規化並保留每個正規化字元對回原文的索引（座標對位用）：
     全形→半形、小寫、繁簡歸一、去掉空白與標點。 */
  function normalizeWithMap(text) {
    var src = String(text || '');
    var out = '', map = [];
    for (var i = 0; i < src.length; i++) {
      var ch = src[i];
      var code = ch.charCodeAt(0);
      if (code >= 0xff01 && code <= 0xff5e) ch = String.fromCharCode(code - 0xfee0);
      if (code === 0x3000) ch = ' ';
      ch = normChar(ch).toLowerCase();
      if (/[\s\p{P}\p{S}]/u.test(ch)) continue;
      out += ch; map.push(i);
    }
    return { text: out, map: map };
  }
  function normalizeKeyword(kw) { return normalizeWithMap(kw).text; }
  function synonymsOf(query) {
    var q = normalizeKeyword(query), out = [];
    SYNONYM_GROUPS.forEach(function (group) {
      var hit = group.some(function (w) {
        var n = normalizeKeyword(w);
        return n === q || (q.length >= 2 && n.indexOf(q) >= 0) ||
          /* 長詞組含同義詞根（保固條款→保固）只限無空白中文，
             英文片語（skydio manual）不靠單字同義搶先命中 */
          (n.length >= 2 && q.indexOf(n) >= 0 && !/\s/.test(query) &&
            /[\u3400-\u9fff]/.test(q));
      });
      if (hit) group.forEach(function (w) {
        if (normalizeKeyword(w) !== q && out.indexOf(w) < 0) out.push(w);
      });
    });
    return out;
  }
  /* 擴展清單（供預覽/訊息/測試）：原詞＋AI 給的 keywords＋內建同義詞 */
  function expandKeywords(query, keywords) {
    var out = [], seen = {};
    [query].concat(keywords || []).concat(synonymsOf(query))
      .forEach(function (w) {
        var t = String(w || '').trim(), n = normalizeKeyword(t);
        if (t && n && !seen[n]) { seen[n] = 1; out.push(t); }
      });
    return out;
  }
  function editDistance(a, b, cap) {
    var m = a.length, n = b.length;
    if (Math.abs(m - n) > cap) return cap + 1;
    var prevPrev = [], prev = [], cur = [], i, j;
    for (j = 0; j <= n; j++) prev[j] = j;
    for (i = 1; i <= m; i++) {
      cur[0] = i;
      var rowMin = cur[0];
      for (j = 1; j <= n; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1,
          prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        /* 相鄰字母換位算 1（Skdyio↔Skydio、OCR/打字常見），
           舊版算 2 超過容錯上限，明明只差換位卻找不到 */
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
          cur[j] = Math.min(cur[j], prevPrev[j - 2] + 1);
        if (cur[j] < rowMin) rowMin = cur[j];
      }
      if (rowMin > cap) return cap + 1;
      prevPrev = prev; prev = cur; cur = [];
    }
    return prev[n];
  }
  var FUZZY_LEVELS = ['精確', '正規化', '同義/近義', '部分關鍵字', '近似'];
  /* 在一段原文裡模糊搜尋。opts.keywords=AI 擴展詞；opts.maxHits。
     回 {matches:[{start,end,matched,via,level}], level, via, relaxed}
     start/end 為原文索引（end 不含）。只回第一個有命中的放寬等級，
     精確有命中就不混入模糊結果，避免標記一堆不相干處。 */
  function fuzzySearchText(text, query, opts) {
    opts = opts || {};
    var maxHits = opts.maxHits || 300;
    var src = String(text || '');
    var q = String(query || '').trim();
    var empty = { matches: [], level: -1, via: '', relaxed: false };
    if (!src || !q) return empty;
    var norm = normalizeWithMap(src);
    var nq = normalizeKeyword(q);
    if (!nq) return empty;
    function collect(needleNorm, via, level) {
      var hits = [], at = 0;
      if (!needleNorm) return hits;
      for (;;) {
        var idx = norm.text.indexOf(needleNorm, at);
        if (idx < 0 || hits.length >= maxHits) break;
        var start = norm.map[idx];
        var end = norm.map[idx + needleNorm.length - 1] + 1;
        hits.push({ start: start, end: end, matched: src.slice(start, end),
          via: via, level: level });
        at = idx + Math.max(1, needleNorm.length);
      }
      return hits;
    }
    function done(hits, level, via) {
      return { matches: hits, level: level, via: via, relaxed: level > 0 };
    }
    /* 0 精確（原文子字串，不分大小寫） */
    var exact = [], lower = src.toLowerCase(), lq = q.toLowerCase(), at = 0;
    for (;;) {
      var ei = lower.indexOf(lq, at);
      if (ei < 0 || exact.length >= maxHits) break;
      exact.push({ start: ei, end: ei + q.length,
        matched: src.slice(ei, ei + q.length), via: q, level: 0 });
      at = ei + Math.max(1, q.length);
    }
    if (exact.length) return done(exact, 0, q);
    /* 1 正規化：全半形/大小寫/繁簡/空白標點差異 */
    var hits1 = collect(nq, q, 1);
    if (hits1.length) return done(hits1, 1, q);
    /* 2 同義/近義：AI keywords 優先，其次內建同義詞表 */
    var alts = expandKeywords(q, opts.keywords).slice(1);
    for (var ai = 0; ai < alts.length; ai++) {
      var hits2 = collect(normalizeKeyword(alts[ai]), alts[ai], 2);
      if (hits2.length) return done(hits2, 2, alts[ai]);
    }
    /* 3 部分關鍵字：長詞組拆詞全中（同一小段內），或長中文詞取
       最長子字串（去頭去尾逐步縮短，至少 3 字或原長六成） */
    var tokens = q.split(/[\s,，、;；/]+/).map(function (t) {
      return t.trim(); }).filter(function (t) {
      return normalizeKeyword(t).length >= 2; });
    if (tokens.length >= 2) {
      var ntoks = tokens.map(normalizeKeyword);
      var firstHits = collect(ntoks[0], tokens[0], 3);
      var windowHits = [];
      firstHits.forEach(function (h) {
        var from = Math.max(0, h.start - 40);
        var seg = normalizeKeyword(src.slice(from, h.end + 80));
        if (ntoks.every(function (t) { return seg.indexOf(t) >= 0; }))
          windowHits.push(h);
      });
      if (windowHits.length) return done(windowHits, 3, tokens.join('＋'));
    }
    if (nq.length >= 4) {
      var minLen = Math.max(3, Math.ceil(nq.length * 0.6));
      for (var len = nq.length - 1; len >= minLen; len--) {
        for (var off = 0; off + len <= nq.length; off++) {
          var sub = nq.slice(off, off + len);
          var hits3 = collect(sub, sub, 3);
          if (hits3.length) return done(hits3, 3, sub);
        }
      }
    }
    /* 4 近似：容錯 1 字（長詞 2 字），滑動視窗編輯距離；
       要求首字相同或距離為 1，避免亂配。 */
    if (nq.length >= 3) {
      var cap = nq.length >= 7 ? 2 : 1;
      var best = [], bestDist = cap + 1;
      for (var wlen = nq.length - cap; wlen <= nq.length + cap; wlen++) {
        if (wlen < 2) continue;
        for (var i = 0; i + wlen <= norm.text.length; i++) {
          var cand = norm.text.slice(i, i + wlen);
          if (cand[0] !== nq[0] && cand[cand.length - 1] !== nq[nq.length - 1])
            continue;
          var d = editDistance(nq, cand, cap);
          if (d > cap || d === 0) continue;
          if (d < bestDist) { bestDist = d; best = []; }
          if (d === bestDist && best.length < maxHits) {
            var st = norm.map[i], en = norm.map[i + wlen - 1] + 1;
            if (!best.some(function (h) { return h.start === st; }))
              best.push({ start: st, end: en, matched: src.slice(st, en),
                via: src.slice(st, en), level: 4 });
          }
        }
      }
      if (best.length) return done(best, 4, best[0].matched);
    }
    return empty;
  }
  /* 把帶座標的詞（文字層 items 或 OCR 詞）組成可搜尋文字＋索引：
     OCR 詞沒有 start/end，舊版執行器只吃文字層，圖片/掃描頁
     明明看得到字卻永遠找不到（wang Skydio 教學截圖）。 */
  function buildSearchItems(items) {
    var text = '', out = [];
    (items || []).forEach(function (it) {
      var str = String((it && (it.str != null ? it.str : it.text)) || '');
      if (!str.trim()) return;
      var start = text.length;
      text += str + ' ';
      out.push(Object.assign({}, it, { str: str, start: start,
        end: start + str.length }));
    });
    return { text: text, items: out };
  }
  /* 放寬說明（執行訊息用，明說用了哪個詞） */
  function fuzzyRelaxNote(query, result) {
    if (!result || !result.matches || !result.matches.length) return '';
    if (!result.relaxed) return '';
    return '（精確找不到「' + query + '」，已自動放寬用' +
      FUZZY_LEVELS[result.level] + '關鍵字「' + result.via + '」）';
  }

  /* ---------- 第二期：翻譯取代原文 ---------- */
  /* 目標語言正規化：接受語言代碼（ru、zh-TW…）或顯示名稱（俄文、
     繁體中文（台灣用語）…）；沒給或看不懂時維持舊預設繁體中文。 */
  var TRANSLATE_TARGET_LABELS = {
    'zh-tw': '繁體中文', 'zh-cn': '簡體中文', en: '英文', ja: '日文',
    ko: '韓文', vi: '越南文', th: '泰文', id: '印尼文', fr: '法文',
    de: '德文', es: '西班牙文', ru: '俄文'
  };
  function normalizeTranslateTarget(targetLang) {
    var s = String(targetLang || '').trim();
    if (!s) return 'zh-tw';
    var code = s.toLowerCase();
    if (TRANSLATE_TARGET_LABELS[code]) return code;
    for (var k in TRANSLATE_TARGET_LABELS)
      if (s.indexOf(TRANSLATE_TARGET_LABELS[k]) === 0) return k;
    if (s.indexOf('中文') >= 0) return 'zh-tw';
    return 'zh-tw';
  }
  /* 各文字系統字數：判斷段落「已經是目標語言」靠主要文字系統，
     不再寫死目標是中文（wang 回報：選俄文後中文段落全被跳過，
     還顯示「可能已是中文」）。 */
  var SCRIPT_RES = {
    han: /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g,
    kana: /[\u3040-\u30ff\uff66-\uff9d]/g,
    hangul: /[\u1100-\u11ff\uac00-\ud7af]/g,
    cyrillic: /[\u0400-\u04ff]/g,
    thai: /[\u0e00-\u0e7f]/g,
    latin: /[A-Za-z\u00c0-\u024f\u1e00-\u1eff]/g,
    other: /[\u0370-\u03ff\u0590-\u05ff\u0600-\u06ff\u0900-\u097f]/g
  };
  var TARGET_SCRIPT = {
    'zh-tw': 'han', 'zh-cn': 'han', ja: 'kana', ko: 'hangul',
    ru: 'cyrillic', th: 'thai', en: 'latin', vi: 'latin', id: 'latin',
    fr: 'latin', de: 'latin', es: 'latin'
  };
  /* 拉丁字母語言之間（英→法等）文字系統相同，靠常見虛詞粗分；
     分不出來時寧可送翻（模型會回近似原文），不誤跳過。 */
  var LATIN_STOPWORDS = {
    en: 'the and of to in is for with on are this that from or an be by not do does use using please if you your',
    fr: 'le les des du et est dans pour avec sur ne pas une aux ce cette par plus qui que au en un la de',
    de: 'der die das und ist den von mit sich des auf für im dem nicht ein eine als auch werden aus er sie es zu am',
    es: 'el los las una para con por del es que se su al lo como más pero sus ya este esta en un la de',
    id: 'yang dan di untuk dengan adalah ini itu dari pada tidak atau akan dalam anda juga dapat telah oleh',
    vi: 'và của là trong cho với các được người không để một những này khi có đã sẽ bị do'
  };
  function detectLatinLang(t) {
    if (/[ß]/.test(t)) return 'de';
    if (/[ñ¡¿]/.test(t)) return 'es';
    if ((t.match(/[ăâđêôơư]/gi) || []).length >= 2) return 'vi';
    var words = t.toLowerCase()
      .match(/[a-z\u00c0-\u024f\u1e00-\u1eff]+/g) || [];
    var scores = {}, best = '', bestScore = 0, second = 0;
    Object.keys(LATIN_STOPWORDS).forEach(function (code) {
      var set = LATIN_STOPWORDS[code].split(' ');
      var n = 0;
      words.forEach(function (w) { if (set.indexOf(w) >= 0) n++; });
      scores[code] = n;
      if (n > bestScore) { second = bestScore; bestScore = n; best = code; }
      else if (n > second) second = n;
    });
    return bestScore >= 2 && bestScore > second ? best : '';
  }
  /* 是否值得翻譯：依「目前目標語言」判斷。含字母、非純數字/符號/
     網址，且主要文字不是目標語言才翻。例：目標俄文時中文、英文
     段落都要翻，已是俄文才跳過；目標繁中時維持舊行為（中文跳過）。
     數字、日期、編號、網址本身不翻，避免把資料翻壞。 */
  function isTranslatable(text, targetLang) {
    var t = String(text || '').trim();
    var target0 = normalizeTranslateTarget(targetLang);
    /* #193 單一中文字（如時刻表車種欄拆出的「快」）也要翻；
       舊版 length<2 直接跳過，永遠漏譯。 */
    if (t.length < 2)
      return /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(t) &&
        target0 !== 'zh-tw' && target0 !== 'zh-cn' && target0 !== 'ja';
    if (/^https?:\/\/\S+$/i.test(t)) return false;
    if (/^[\d\s.,:%+\-/()]+$/.test(t)) return false;
    var counts = {}, total = 0;
    Object.keys(SCRIPT_RES).forEach(function (k) {
      counts[k] = (t.match(SCRIPT_RES[k]) || []).length;
      total += counts[k];
    });
    if (!total) return false;
    var target = normalizeTranslateTarget(targetLang);
    var kanaShare = counts.kana / total;
    if (target === 'ja') {
      /* 日文＝假名＋漢字；純漢字（中文）沒有假名，要翻成日文 */
      if (kanaShare >= 0.1 && (counts.kana + counts.han) / total > 0.5)
        return false;
      return true;
    }
    if ((target === 'zh-tw' || target === 'zh-cn') && kanaShare >= 0.1)
      return true; // 日文段落翻成中文
    /* #193 混排殘留：已大部分是目標語言、但仍含漢字（如上一輪
       半譯的「Сегмент 快3054…」）仍要納入重翻，否則重跑也修不回。 */
    if (target !== 'zh-tw' && target !== 'zh-cn' && target !== 'ja' &&
        (counts.han >= 1 || counts.kana >= 1 ||
         (target !== 'ko' && counts.hangul >= 1)))
      return true;
    var script = TARGET_SCRIPT[target];
    if (counts[script] / total > 0.5) {
      if (script === 'latin')
        return detectLatinLang(t) !== target; // 已是目標拉丁語言才跳過
      return false; // 主要文字已是目標語言
    }
    return true;
  }
  /* 沒有可翻段落時的白話訊息：依目標語言講，不再一律說「已是中文」。 */
  function emptyTranslateMessage(targetLang, noTextPages) {
    var label = TRANSLATE_TARGET_LABELS[normalizeTranslateTarget(targetLang)];
    return noTextPages
      ? '範圍內沒有可翻譯的文字（圖片頁已自動 OCR／視覺辨識仍未取得文字，或文字可能已是' +
        label + '）'
      : '範圍內沒有需要翻譯的段落（可能已是' + label + '）';
  }
  /* 圖示字元清理：PDF 圖示字型擷取常變 □/�/私用區字元，送翻與
     畫回譯文都會變亂碼壓住原彩色圖示；原文與譯文都先清掉。 */
  function cleanTranslateText(text) {
    return String(text || '')
      .replace(/[\u25a1\u25a0\ufffd\ufeff]/g, ' ')
      .replace(/[\ue000-\uf8ff]/g, ' ')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/ *\n */g, '\n').trim();
  }
  function scriptCounts(t) {
    var counts = {}, total = 0;
    Object.keys(SCRIPT_RES).forEach(function (k) {
      counts[k] = (String(t || '').match(SCRIPT_RES[k]) || []).length;
      total += counts[k];
    });
    counts.total = total;
    return counts;
  }
  /* 譯文品質檢查（wang 截圖：整份譯俄文顯示已取代 401 段，後半
     仍是中文）：小模型把原文照抄回來不能算成功。目標非中文時
     譯文殘留明顯中文、或幾乎照抄原文、或完全沒有目標文字系統，
     都判漏譯，交由呼叫端嚴格重送；仍失敗就未勾選標記，不假裝。 */
  function validateTranslation(orig, translated, targetLang) {
    var src = cleanTranslateText(orig);
    var out = cleanTranslateText(translated);
    if (!out) return { ok: false, reason: '譯文空白', text: out };
    var target = normalizeTranslateTarget(targetLang);
    var oc = scriptCounts(src), tc = scriptCounts(out);
    var norm = function (t) {
      return t.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
    };
    var ns = norm(src), no = norm(out);
    if (ns.length >= 4 && no === ns)
      return { ok: false, reason: '譯文幾乎照抄原文', text: out };
    /* #193 零容忍：wang 截圖「Сегмент 快3054…」單一「快」在長俄文
       列中佔比 <=5%，舊門檻（>=2 字或 >5%）放行計入已取代。
       目標非中文/非日文時，任一漢字即漏譯；假名（目標非日文）、
       諺文（目標非韓文）殘留同樣判漏譯，交嚴格重送。 */
    if (target !== 'zh-tw' && target !== 'zh-cn' && target !== 'ja') {
      if (tc.han >= 1 || tc.kana >= 1 ||
          (target !== 'ko' && tc.hangul >= 1))
        return { ok: false, reason: '譯文仍殘留中文', text: out };
    }
    if (target === 'ja' && oc.han >= 2 && tc.kana === 0 && tc.han >= 2)
      return { ok: false, reason: '譯文仍殘留中文（無假名）', text: out };
    var script = TARGET_SCRIPT[target];
    if (oc.total >= 2 && tc.total >= 2) {
      if (target === 'ja') {
        if ((tc.kana + tc.han) / tc.total < 0.3)
          return { ok: false, reason: '譯文不是日文', text: out };
      } else if (script === 'latin') {
        if (tc.latin / tc.total < 0.5)
          return { ok: false, reason: '譯文不是目標語言', text: out };
        var detected = detectLatinLang(out);
        if (detected && detected !== target && oc.latin / Math.max(1, oc.total) > 0.5)
          return { ok: false, reason: '譯文仍是原文語言', text: out };
      } else if (tc[script] / tc.total < 0.3) {
        return { ok: false, reason: '譯文不是目標語言', text: out };
      }
    }
    return { ok: true, reason: '', text: out };
  }
  /* 依字數/段數切批送模型，避免整份文件一次塞爆上下文 */
  function chunkSegments(segments, maxChars, maxCount) {
    maxChars = maxChars || 3000; maxCount = maxCount || 20;
    var chunks = [], cur = [], chars = 0;
    (segments || []).forEach(function (seg) {
      var len = String(seg.text || '').length;
      if (cur.length && (chars + len > maxChars || cur.length >= maxCount)) {
        chunks.push(cur); cur = []; chars = 0;
      }
      cur.push(seg); chars += len;
    });
    if (cur.length) chunks.push(cur);
    return chunks;
  }
  function buildTranslateMessages(segments, targetLang, opts) {
    var lang = targetLang || '繁體中文（台灣用語）';
    var firstId = segments.length ? segments[0].id : 'p1b0';
    /* #152：台灣用語/中英對照只適用繁中目標；選俄文等其他語言時
       明確要求譯文只用該語言，避免混入中文說明。 */
    var isZhTw = lang.indexOf('繁體中文') === 0;
    var system = '你是專業文件翻譯。把每段原文翻譯成' + lang + '，' +
      (isZhTw
        ? '用台灣慣用詞彙與標點，不要用中國大陸用語。'
        : '譯文只用' + lang + '，不要混入其他語言的說明。') +
      '保留數字、日期、金額、編號、型號與網址原樣；' +
      (isZhTw ? '' : '地名、站名、公司名、車種名（如區間快、自強、莒光）也要音譯或意譯成' +
        lang + '，譯文絕對不可留下中文漢字（任何一個都不行）；') +
      (isZhTw ? '介面按鈕/選單名稱用「中文（English）」中英對照。' : '') +
      '保留原文的清單符號/編號與換行，不要把多個清單項目併成一段。' +
      '只輸出一個 JSON 物件，格式範例：{"translations":[{"id":"' + firstId +
      '","text":"譯文"}]}。' +
      '每段都要回一筆，id 必須照抄原文前的方括號內容（例如 ' + firstId +
      '），不可改編號、不可新增段落、不要加說明、不要寫程式碼。' +
      (opts && opts.strict
        ? '上一輪有段落漏譯或殘留原文語言：這次每段都必須完整翻成' + lang +
          '，地名、站名、公司名也要音譯或意譯成' + lang +
          '，絕對不可照抄原文、不可留下中文漢字（任何一個都不行）（目標為中文時不可留下整段外文）。' +
          '車種與站名逐字處理：如「區間快3054（枋寮 → 新左營）」要整段譯成' + lang +
          '（車種音譯或意譯、站名音譯），「詳細資訊」等短標題也要完整譯出，不可半譯。'
        : '');
    var user = '共 ' + segments.length + ' 段，id 依序為：' +
      segments.map(function (seg) { return seg.id; }).join('、') + '\n\n' +
      segments.map(function (seg) {
        return '[' + seg.id + ']\n' +
          cleanTranslateText(seg.text).replace(/\s*\n\s*/g, ' ');
      }).join('\n\n');
    return [{ role: 'system', content: system }, { role: 'user', content: user }];
  }
  /* 小模型容錯解析（wang 回報：小模型一直「未知段落 id」整批失敗）：
     id 變形（[p1b0]/"p1 b0"/P1B0/數字序號/1.）自動對位；未知 id 的
     譯文依序補到漏掉的段落；重複保留第一筆；空/過長只算漏段；
     根層陣列、{id:譯文} 對照表、替代欄位名、純文字 [id] 譯文、
     單段純文字回覆都能救。只在完全救不到任何譯文時才丟白話錯誤，
     絕不因一筆 id 不對就整批拒絕。回 {translations, missing, repaired}。 */
  function normSegId(raw) {
    return String(raw == null ? '' : raw).trim()
      .replace(/^[\[\(【「"']+|[\]\)】」"',:：.。]+$/g, '')
      .replace(/[\s_-]+/g, '').toLowerCase();
  }
  function segTextOf(t) {
    if (typeof t === 'string') return t;
    if (!isPlainObject(t)) return '';
    var keys = ['text', 'translation', 'translated', 'content', 'value',
      'result', '譯文', '翻譯'];
    for (var i = 0; i < keys.length; i++)
      if (typeof t[keys[i]] === 'string') return t[keys[i]];
    return '';
  }
  function segIdOf(t) {
    if (!isPlainObject(t)) return '';
    var keys = ['id', 'segment', 'segmentId', 'segment_id', 'key', '段落', '編號'];
    for (var i = 0; i < keys.length; i++)
      if (t[keys[i]] != null && String(t[keys[i]]).trim()) return t[keys[i]];
    return '';
  }
  function parseTranslations(text, expectedIds, targetLang) {
    var segById = {};
    var expected = (expectedIds || []).map(function (x) {
      if (x && typeof x === 'object') { segById[x.id] = x; return x.id; }
      return x;
    });
    var byNorm = {};
    expected.forEach(function (id, i) {
      byNorm[normSegId(id)] = id;
      byNorm[String(i + 1)] = byNorm[String(i + 1)] || id; // 序號 1..N
      byNorm['s' + (i + 1)] = id;
    });
    var items = null;
    try {
      var obj = parsePlan(text);
      if (Array.isArray(obj)) items = obj;
      else if (isPlainObject(obj)) {
        if (Array.isArray(obj.translations)) items = obj.translations;
        else if (isPlainObject(obj.translations))
          items = Object.keys(obj.translations).map(function (k) {
            return { id: k, text: segTextOf(obj.translations[k]) };
          });
        else {
          var keys = Object.keys(obj).filter(function (k) {
            return typeof obj[k] === 'string';
          });
          if (keys.length) items = keys.map(function (k) {
            return { id: k, text: obj[k] };
          });
        }
      }
    } catch (e) { items = null; }
    if (!items) {
      /* 純文字救援：[id] 譯文 / id: 譯文 逐行；或單段直接整段當譯文 */
      var raw = String(text || '').trim()
        .replace(/```(?:json)?/g, '').trim();
      var lines = raw.split(/\n+/).map(function (l) { return l.trim(); })
        .filter(Boolean);
      var salvaged = [];
      lines.forEach(function (line) {
        var m = line.match(/^\[?([A-Za-z]?\d+(?:[bB]\d+)?)\]?\s*[:：.、)]\s*(.+)$/) ||
          line.match(/^\[([^\]]+)\]\s*(.+)$/);
        if (m && byNorm[normSegId(m[1])])
          salvaged.push({ id: m[1], text: m[2] });
      });
      if (salvaged.length) items = salvaged;
      else if (expected.length === 1 && raw && !/^\s*[\[{]/.test(raw))
        items = [{ id: expected[0], text: raw }];
      else items = [];
    }
    var out = {}, repaired = 0, orphans = [], rejected = {};
    items.forEach(function (t) {
      var txt = cleanTranslateText(segTextOf(t));
      if (!txt || txt.length > 8000) return; // 空/過長：算漏段，不整批失敗
      var id = byNorm[normSegId(segIdOf(t))];
      if (id && !out[id]) {
        var seg = segById[id];
        if (seg && targetLang) {
          var v = validateTranslation(seg.text || seg.orig || '', txt, targetLang);
          if (!v.ok) { rejected[id] = v.reason; return; }
          txt = v.text;
        }
        out[id] = txt; return;
      }
      if (id && out[id]) { repaired++; return; } // 重複：保留第一筆
      orphans.push(txt); // 未知 id：先收著，依序補漏段
    });
    var missing = expected.filter(function (id) { return !out[id]; });
    /* 未知 id 譯文依序補到漏段（小模型常自創編號但順序正確） */
    while (orphans.length && missing.length) {
      var candId = missing[0], candTxt = orphans.shift();
      var candSeg = segById[candId];
      if (candSeg && targetLang) {
        var cv = validateTranslation(candSeg.text || candSeg.orig || '', candTxt, targetLang);
        if (!cv.ok) { rejected[candId] = cv.reason; continue; }
        candTxt = cv.text;
      }
      out[missing.shift()] = candTxt;
      repaired++;
    }
    missing = expected.filter(function (id) { return !out[id]; });
    if (!Object.keys(out).length)
      throw new Error('模型這次沒有回傳可用的譯文（格式跑掉或內容空白）。' +
        '已自動改逐段重送；若仍失敗，請換大一點的模型或縮小翻譯範圍。');
    return { translations: out, missing: missing, repaired: repaired, rejected: rejected };
  }
  /* 譯文塞回原區塊的字級估算：中文字寬≈字級、半形≈0.55 字級。
     依區塊寬高估行數，必要時縮字級（下限 6），避免譯文溢出蓋到下文。 */
  function estimateWidth(text, size) {
    var w = 0;
    String(text || '').split('').forEach(function (ch) {
      if (/[\u3400-\u9fff\uff00-\uffef]/.test(ch)) w += size;
      else if (/[\u0400-\u04ff]/.test(ch))
        w += size * (/[A-Z\u0400-\u042f]/.test(ch) ? 0.74 : 0.62); // 西里爾較寬
      else if (/[A-Z]/.test(ch)) w += size * 0.68;
      else if (/[iljtf.,:;|']/.test(ch)) w += size * 0.32;
      else if (/\s/.test(ch)) w += size * 0.3;
      else w += size * 0.55;
    });
    return w;
  }
  function fitFontSize(origSize, translated, width, height, lineHeight) {
    var size = Math.max(6, origSize || 12);
    var lh = lineHeight || 1.3;
    var w = Math.max(20, width || 200), h = Math.max(size, height || size * lh);
    while (size > 6) {
      // 逐顯式行估算＋換行損耗，避免清單/段落譯文擠出原框蓋到下文
      var lines = String(translated || '').split('\n').reduce(function (n, para) {
        // 英文詞不斷字估行數（與畫面/匯出換行一致）
        var tokens = para.match(/[\p{L}\p{N}][\p{L}\p{N}._%+\/-]*|\s+|./gu) || [];
        var count = 1, cur = 0;
        tokens.forEach(function (tok) {
          var tw = estimateWidth(tok, size) * 1.05;
          if (cur > 0 && cur + tw > w) { count++; cur = /^\s+$/.test(tok) ? 0 : tw; }
          else cur += tw;
        });
        return n + count;
      }, 0);
      if (size + (lines - 1) * size * lh <= h + size * 0.2) break; // 首行佔字級、其後每行佔行距
      size = Math.round((size - 0.5) * 10) / 10;
    }
    return size;
  }
  /* #193 翻譯排版防遮擋（wang 截圖：譯文變長後字級/換行壓到圖片與線條）：
     先依圖片、線條、表格格線與鄰近文字算安全框，再在安全框內找
     「字級最大、擴框最少」的排版；縮到可讀下限仍放不下就標 overflow，
     由預覽取消勾選、執行時跳過，不靜默套用壓住其他內容。 */
  function wrapTranslateText(text, width, size, bold) {
    var maxW = Math.max(8, (width || 0) - 2); // 左右各留 1pt（放寬：表格小欄不被留白吃掉）
    var factor = bold ? 1.06 : 1;
    var lines = [];
    String(text || '').split('\n').forEach(function (para) {
      if (!para.trim()) { lines.push(''); return; }
      /* Unicode 單字整體換行（俄文/英文不斷字）；只有單字本身寬於欄寬
         才逐字斷，避免截圖中「Функци/я」「Препятст/вие」式亂斷。 */
      var tokens = para.match(/[\p{L}\p{N}][\p{L}\p{N}._%+\/-]*|\s+|./gu) || [];
      var line = '';
      function push() { if (line.trim()) lines.push(line.replace(/\s+$/, '')); line = ''; }
      tokens.forEach(function (tok) {
        if (/^\s+$/.test(tok)) {
          if (line && estimateWidth(line + ' ', size) * factor <= maxW) line += ' ';
          return;
        }
        if (estimateWidth(line + tok, size) * factor * 1.05 <= maxW) { line += tok; return; }
        if (line.trim()) push();
        if (estimateWidth(tok, size) * factor * 1.05 <= maxW) { line = tok; return; }
        Array.from(tok).forEach(function (ch) {
          if (line && estimateWidth(line + ch, size) * factor * 1.05 > maxW) push();
          line += ch;
        });
      });
      push();
    });
    return lines.length ? lines : [''];
  }
  function rectOverlap(a, b) {
    var ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    var iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return ix > 0 && iy > 0 ? { x: ix, y: iy, area: ix * iy } : null;
  }
  function origSizeCap(seg) { return Math.max(6, (seg && seg.fontSize) || 12); }
  function planTranslateLayout(seg, translated, obstacles, page) {
    seg = seg || {}; page = page || {};
    var pageW = page.w || seg.pageW || 612, pageH = page.h || seg.pageH || 792;
    var orig = { x: seg.x || 0, y: seg.y || 0,
      w: Math.max(12, seg.w || 120), h: Math.max(8, seg.h || (seg.fontSize || 12) * 1.3) };
    var top = orig.y + orig.h;
    var obs = (obstacles || seg.obstacles || []).filter(function (o) {
      if (!o || !isFinite(o.x) || !isFinite(o.y) || !(o.w > 0) || !(o.h > 0))
        return false;
      /* 根本修正（翻譯炸開）：障礙清單含自己所屬的整塊文字區塊時，
         它完全包住本段，舊版文字避讓以「重疊面積不得大於原重疊」
         判斷，母區塊讓門檻變無限大、避讓形同失效，譯文框一路
         擴進鄰段。完全包住本段的文字障礙是母區塊，不是鄰居，排除。 */
      if (o.kind === 'text' && o.x <= orig.x + 1 && o.y <= orig.y + 1 &&
          o.x + o.w >= orig.x + orig.w - 1 &&
          o.y + o.h >= orig.y + orig.h - 1 &&
          (o.w > orig.w + 4 || o.h > orig.h + 4)) return false;
      /* 誤判放不下（wang 截圖 Skydio 投影片）：原文就印在整頁背景圖/
         底圖上，圖片完全包住本段。舊版把背景圖當障礙，任何譯文框
         都「壓到圖片」被拒，大標題與條列明明放得下全被判 overflow
         取消勾選。原文所在底圖不是要避開的圖片，排除；旁邊的圖片
         （只擦到原框邊緣）仍是障礙，擴框不得壓入。 */
      if (o.kind === 'image') {
        var imgOv = rectOverlap(orig, o);
        if (imgOv && imgOv.area >= orig.w * orig.h * 0.5) return false;
      }
      return true;
    });
    /* 表格格線：垂直線決定欄左右界、水平線決定格上下界。
       只認跨過本段中心附近的長線，避免一般底線把段落誤判成表格。 */
    var cx = orig.x + orig.w / 2, cy = orig.y + orig.h / 2;
    var cellLeft = null, cellRight = null, cellBottom = null, cellTop = null;
    obs.forEach(function (o) {
      if (o.kind !== 'line') return;
      var vertical = o.w <= 2.5 && o.h >= Math.max(18, orig.h * 0.8);
      var horizontal = o.h <= 2.5 && o.w >= Math.max(24, orig.w * 0.5);
      if (vertical && cy >= o.y - 2 && cy <= o.y + o.h + 2) {
        if (o.x + o.w <= cx && (cellLeft == null || o.x + o.w > cellLeft)) cellLeft = o.x + o.w;
        if (o.x >= cx && (cellRight == null || o.x < cellRight)) cellRight = o.x;
      }
      if (horizontal && cx >= o.x - 2 && cx <= o.x + o.w + 2) {
        if (o.y + o.h <= cy && (cellBottom == null || o.y + o.h > cellBottom)) cellBottom = o.y + o.h;
        if (o.y >= cy && (cellTop == null || o.y < cellTop)) cellTop = o.y;
      }
    });
    var inTable = cellLeft != null && cellRight != null && cellRight - cellLeft >= 24;
    /* 放寬限制（wang：翻譯塞不進去、連「好的」都被取消勾選）：
       表格格線留白由 3pt 改 1pt，安全框至少保留原格高度，
       小列高不被留白吃掉；仍以格線為界，不跨格。 */
    var left = inTable ? Math.max(orig.x, cellLeft + 1) : orig.x;
    var rightLimit = Math.min(pageW - 24, inTable ? cellRight - 1 : pageW - 24);
    var bottomLimit = Math.max(24, inTable && cellBottom != null ? cellBottom + 1 : 24);
    var topLimit = Math.min(pageH - 18, inTable && cellTop != null ? cellTop - 1 : pageH - 18);
    /* 鄰近文字/圖片/線條：右方同高者限制擴寬，下方同欄者限制增高，
       上方同欄者限制往上。原框已壓到的圖片/線條也要把安全框縮回來。 */
    obs.forEach(function (o) {
      if (o.kind === 'line' && inTable) return; // 格線已處理
      var overlapY = Math.min(top, o.y + o.h) - Math.max(orig.y, o.y);
      var overlapX = Math.min(orig.x + orig.w, o.x + o.w) - Math.max(left, o.x);
      if (overlapY > 2 && o.x > left + 8)
        rightLimit = Math.min(rightLimit, o.x - (o.kind === 'text' ? 8 : 4));
      if (overlapX > 4 && o.y + o.h < top - 2)
        bottomLimit = Math.max(bottomLimit, o.y + o.h + (o.kind === 'text' ? 3 : 4));
      if (overlapX > 4 && o.y > orig.y + 2)
        topLimit = Math.min(topLimit, o.y - 2);
    });
    if (rightLimit < left + 24) rightLimit = Math.min(pageW - 18, left + Math.max(24, orig.w));
    if (bottomLimit > orig.y) bottomLimit = orig.y;
    var maxW = Math.max(24, Math.min(rightLimit - left,
      inTable ? rightLimit - left : Math.max(orig.w * 1.8, orig.w + 120)));
    /* 無下方障礙時也不能無限往下長：最多多用約兩行空白，
       超過就縮字或標 overflow，避免蓋住未偵測到的內容。 */
    var maxH = inTable
      ? Math.max(8, Math.min(top, topLimit) - bottomLimit,
          Math.min(orig.h, cellTop != null && cellBottom != null
            ? cellTop - cellBottom - 2 : orig.h))
      : Math.max(8, Math.min(Math.min(top, topLimit) - bottomLimit,
          orig.h + Math.max(18, origSizeCap(seg) * 1.6)));
    var baseW = Math.min(orig.w, maxW), baseH = Math.min(orig.h, maxH);
    var origSize = Math.max(6, seg.fontSize || 12);
    var minSize = Math.max(6, Math.min(origSize, origSize >= 15 ? 9 : 6.5)); // 放寬可讀下限一級
    function searchLayout(minS, maxWv, maxHv) {
    var widths = [];
    [baseW, Math.min(maxWv, baseW * 1.25), Math.min(maxWv, baseW * 1.6), maxWv]
      .forEach(function (w) { w = Math.round(w * 10) / 10;
        if (w >= 24 && widths.indexOf(w) < 0) widths.push(w); });
    var heights = [];
    [baseH, Math.min(maxHv, baseH * 1.35), Math.min(maxHv, baseH * 1.8), maxHv]
      .forEach(function (h) { h = Math.round(h * 10) / 10;
        if (h >= 8 && heights.indexOf(h) < 0) heights.push(h); });
    var best = null;
    for (var size = origSize; size >= minS - 0.01; size -= 0.25) {
      size = Math.round(size * 100) / 100;
      var lh = Math.max(1.1, Math.min(1.35, seg.lineHeight || 1.3));
      if (size < origSize * 0.85) lh = Math.min(lh, 1.16); // 放寬行距下限
      var candW = widths.slice();
      var exactW = Math.min(maxWv, Math.max.apply(null, String(translated || '')
        .split('\n').map(function (para) {
          return estimateWidth(para, size) * (seg.bold ? 1.06 : 1) * 1.05 + 4;
        })));
      exactW = Math.round(exactW * 10) / 10;
      if (exactW >= 24 && candW.indexOf(exactW) < 0) candW.push(exactW);
      candW.forEach(function (w) {
        var lines = wrapTranslateText(translated, w, size, seg.bold);
        /* 放寬需高：原字級本來就塞在原格裡，舊式 size*1.28+2
           讓單行短譯文（如「好的」）也被判放不下、被迫縮到
           6pt 以下。改首行 1.12 倍字級（含降部）、不加額外
           padding；多行仍逐行計行距，不壓下文。 */
        var needH = size * 1.12 + Math.max(0, lines.length - 1) * size * lh;
        var candH = heights.slice();
        if (needH <= maxHv && candH.indexOf(Math.round(needH * 10) / 10) < 0)
          candH.push(Math.round(needH * 10) / 10);
        candH.forEach(function (h) {
          if (needH > h) return;
          var rect = { x: left, y: top - h, w: w, h: h };
          var hits = obs.filter(function (o) {
            if (o.kind === 'line' && inTable) return false;
            var ov = rectOverlap(rect, o);
            if (!ov || ov.x <= 1 || ov.y <= 1) return false;
            if (o.kind === 'text') {
              var origOv = rectOverlap(orig, o);
              return ov.x > 2 && ov.y > 2 &&
                ov.area > (origOv ? origOv.area : 0) + 4;
            }
            return true;
          });
          if (hits.length) return;
          /* 根本修正：舊權重縮 1pt 字＝擴寬約 87pt，規劃器寧可把框
             炸開也不縮字，整頁譯文互相壓。改為優先留在原框內縮字/
             緊行距，擴框是最後手段且越擴越貴（平方成本）。 */
          /* 縮字成本以比例計（12pt 基準 42/pt）：大標題 44→32 是縮
             三成，不該比內文縮 12pt 貴三倍，否則標題寧可斷字換行
             也不自動調字級（wang 截圖大標題）。 */
          var score = (origSize - size) * 42 * Math.sqrt(12 / origSize) +
            Math.pow(Math.max(0, w - orig.w), 1.35) *
              (origSize >= 15 ? 0.55 : 1.5) * Math.min(1, 18 / origSize) +
            Math.pow(Math.max(0, h - orig.h), 1.35) * 2.2 +
            Math.max(0, lines.length - Math.max(1, (seg.lines || []).length)) *
              Math.max(12, size * 1.7) + lines.length * 0.5;
          if (!best || score < best.score)
            best = { x: rect.x, y: rect.y, w: w, h: h, size: size,
              lineHeight: lh, lines: lines, score: score, overflow: false,
              inTable: inTable, shrunk: size < origSize - 0.01,
              expanded: w > orig.w + 1 || h > orig.h + 1 };
        });
      });
    }
    return best;
    }
    var best = searchLayout(minSize, maxW, maxH);
    if (!best) {
      /* 自動調字型再試（wang：明明放得下卻誤判）：第一輪的擴寬/增高
         上限與可讀下限是保守值，判 overflow 前先放寬到安全框全寬/
         全高（仍避開鄰字、圖片、線條與已規劃譯文框），字級再往下
         自動縮一截重找；真的還是放不下才標 overflow 取消勾選。 */
      best = searchLayout(
        Math.max(6, Math.min(minSize, origSize * 0.45)),
        Math.max(maxW, rightLimit - left),
        Math.max(maxH, Math.min(top, topLimit) - bottomLimit));
    }
    if (best) { delete best.score; return best; }
    var lines = wrapTranslateText(translated, maxW, minSize, seg.bold);
    return { x: left, y: top - maxH, w: maxW, h: maxH, size: minSize,
      lineHeight: 1.18, lines: lines, overflow: true, inTable: inTable,
      shrunk: true, expanded: maxW > orig.w + 1 || maxH > orig.h + 1,
      reason: inTable ? '表格格子太小，譯文縮到可讀下限仍放不下'
        : '安全框太小，譯文縮到可讀下限仍放不下，會壓到圖片、線條或鄰近文字' };
  }
  /* 整頁聯合排版（根本修正翻譯炸開）：舊版每段各自規劃，只看原文
     障礙，鄰段同時擴進同一塊空白就互相壓住。改為同頁一起規劃：
     依閱讀順序逐段規劃，已規劃的譯文框以 reserved 硬障礙傳給
     後段，任何兩段譯文框不得重疊；放不下標 overflow 跳過，
     不壓鄰段、不壓圖片線條。items 需含 page/x/y/w/h/translated。 */
  function planTranslateLayouts(items) {
    var list = (items || []).slice();
    var byPage = {};
    list.forEach(function (it, i) {
      it._planIdx = i;
      var pg = it.page == null ? 0 : it.page;
      (byPage[pg] = byPage[pg] || []).push(it);
    });
    var out = new Array(list.length);
    Object.keys(byPage).forEach(function (pg) {
      var pageItems = byPage[pg].slice().sort(function (a, b) {
        return (b.y + b.h) - (a.y + a.h) || a.x - b.x;
      });
      var reserved = [];
      pageItems.forEach(function (it) {
        var obs = (it.obstacles || []).concat(reserved,
          pageItems.filter(function (o) { return o !== it; }).map(function (o) {
            return { x: o.x, y: o.y, w: o.w, h: o.h, kind: 'text' };
          }));
        var plan = planTranslateLayout(it, it.translated, obs,
          { w: it.pageW, h: it.pageH });
        out[it._planIdx] = plan;
        if (plan && !plan.overflow)
          reserved.push({ x: plan.x, y: plan.y, w: plan.w, h: plan.h,
            kind: 'reserved' });
      });
    });
    list.forEach(function (it) { delete it._planIdx; });
    return out;
  }
  /* 翻譯取代排版（wang 回報清單擠成段落、換行亂）：
     清單型區塊逐項拆段，每項保留原 x/y/欄寬/可用高/字級/行距，
     譯文逐項塞回原位置；一般段落（多行滿欄）不拆，維持整段翻譯品質。
     回傳 parts 陣列或 null（不拆）。 */
  var LIST_MARKER = /^([\u2022\u00b7\u25aa\u25e6\-\u2013\u2014*]|\d{1,3}[.)\u3001]|[A-Za-z][.)]|\(\d{1,3}\)|\u7b2c[^\s]{1,4}[\u7ae0\u7bc0\u689d\u9805])\s*/;
  function splitTranslateBlock(block) {
    var lines = ((block && block.lines) || []).filter(function (l) {
      return l && String(l.text || '').trim();
    }).slice().sort(function (a, b) { return b.y - a.y || a.x - b.x; });
    if (!lines.length) return null;
    /* 表格逐格拆段（wang 截圖 #193：檢查表整表併成一段、欄位全失）：
       同列多欄（編號/說明/結果/備註）或編號列反覆出現的區塊是表格，
       每格保留原 x/y/欄寬/列高逐格翻譯；說明欄換行的續行併回上一格。
       一般段落每列只有一格且無編號列，不受影響。 */
    var tableUnits = (function () {
      var rows = [];
      lines.forEach(function (l) {
        var row = rows.find(function (r) {
          return Math.abs(r.y - l.y) <= Math.max(2, (l.size || 12) * 0.45);
        });
        if (!row) { row = { y: l.y, segs: [] }; rows.push(row); }
        row.segs.push(l);
      });
      rows.sort(function (a, b) { return b.y - a.y; });
      rows.forEach(function (row) {
        row.cells = [];
        row.segs.slice().sort(function (a, b) { return a.x - b.x; })
          .forEach(function (seg) {
            var size = seg.size || block.fontSize || 12;
            var parts = (seg.parts || []).filter(function (p) {
              return p && String(p.str || '').trim();
            }).slice().sort(function (a, b) { return a.x - b.x; });
            var cell = null;
            if (parts.length >= 2) parts.forEach(function (p) {
              var gap = cell ? p.x - (cell.x + cell.w) : 0;
              if (!cell || gap >= Math.max(16, size * 1.5)) {
                cell = { x: p.x, y: seg.y, w: p.w || 0, size: size,
                  bold: !!seg.bold, italic: !!seg.italic, texts: [String(p.str).trim()] };
                row.cells.push(cell);
              } else {
                cell.w = Math.max(cell.w, p.x + (p.w || 0) - cell.x);
                cell.texts.push(String(p.str).trim());
              }
            });
            else row.cells.push({ x: seg.x, y: seg.y, w: seg.w || 0, size: size,
              bold: !!seg.bold, italic: !!seg.italic,
              texts: [String(seg.text).trim()] });
          });
        row.cells.forEach(function (c) { c.text = c.texts.join(' ').replace(/\s+/g, ' '); });
        row.text = row.cells.map(function (c) { return c.text; }).join(' ');
      });
      var multiRows = rows.filter(function (r) { return r.cells.length >= 2; }).length;
      var numberedRows = rows.filter(function (r) {
        return /^\d{1,3}(\s|[.)\u3001])/.test(r.text.trim());
      }).length;
      var isTable = (rows.length === 1 && multiRows === 1) ||
        (rows.length >= 3 && multiRows >= 2 &&
          (multiRows >= Math.ceil(rows.length / 3) || numberedRows >= 3));
      if (!isTable) return null;
      var blockRight = block.x + Math.max(1, block.w ||
        Math.max.apply(null, lines.map(function (l) { return l.x + l.w; })) - block.x);
      var colStarts = [];
      rows.forEach(function (r) { r.cells.forEach(function (c) {
        if (!colStarts.some(function (x) { return Math.abs(x - c.x) <= 8; }))
          colStarts.push(c.x);
      }); });
      colStarts.sort(function (a, b) { return a - b; });
      var units = [];
      rows.forEach(function (row, ri) {
        var next = rows[ri + 1];
        row.cells.forEach(function (c) {
          var top = c.y + c.size;
          var bottom = next ? Math.min(c.y - c.size * 0.25,
            next.y + (next.cells[0] ? next.cells[0].size : c.size) + 2)
            : Math.min(c.y - c.size * 0.25,
              block.y != null ? block.y : c.y - c.size * 0.25);
          var nextCol = colStarts.find(function (x) { return x > c.x + 12; });
          var w = Math.max(c.w, (nextCol ? nextCol - 6 : blockRight) - c.x, 24);
          /* 續行：單格列、起點在非首欄、無編號 → 說明欄換行，併回上一格 */
          var prev = units.filter(function (u) {
            return Math.abs(u.x - c.x) <= 8;
          }).pop();
          if (row.cells.length === 1 && c.x > block.x + 20 && prev &&
              !/^\d{1,3}(\s|[.)\u3001])/.test(c.text)) {
            prev.text += ' ' + c.text;
            var prevTop = prev.y + prev.h;
            prev.y = Math.min(prev.y, bottom);
            prev.h = Math.max(prevTop, top) - prev.y;
            prev.lines.push({ x: c.x, y: c.y, w: c.w, size: c.size });
            return;
          }
          units.push({ x: c.x, y: bottom, w: w,
            h: Math.max(c.size * 1.25, top - bottom),
            fontSize: c.size, lineHeight: block.lineHeight || 1.25,
            bold: c.bold, italic: c.italic, tableCell: true,
            lines: [{ x: c.x, y: c.y, w: c.w, size: c.size }],
            text: c.text });
        });
      });
      return units.length >= 2 ? units : null;
    })();
    if (tableUnits) return tableUnits;
    if (lines.length < 2) return null;
    var bw = Math.max(1, block.w || Math.max.apply(null, lines.map(function (l) {
      return l.x + l.w; })) - block.x);
    var markers = lines.filter(function (l) { return LIST_MARKER.test(l.text.trim()); }).length;
    var short = lines.filter(function (l) { return l.w < bw * 0.8; }).length;
    var full = lines.filter(function (l) { return l.w > bw * 0.85; }).length;
    var isList = markers >= 2 ||
      (lines.length >= 3 && short >= Math.ceil(lines.length * 2 / 3) && full <= 1);
    if (!isList) return null;
    var items = [];
    lines.forEach(function (l) {
      var isMarker = LIST_MARKER.test(l.text.trim());
      var cur = items[items.length - 1];
      // 續行：無符號且縮排比項目起點深（hanging indent）→併入上一項
      var continuation = cur && !isMarker && markers >= 2 &&
        l.x > cur.lines[0].x + (l.size || 12) * 0.6;
      if (continuation) cur.lines.push(l);
      else items.push({ lines: [l] });
    });
    if (items.length < 2) return null;
    var right = block.x + bw;
    return items.map(function (it, idx) {
      var ls = it.lines;
      var size = Math.round(ls.map(function (l) { return l.size || 12; })
        .sort(function (a, b) { return a - b; })[Math.floor(ls.length / 2)] * 10) / 10;
      var top = ls[0].y + (ls[0].size || size);
      var bottom = ls[ls.length - 1].y - size * 0.25;
      var next = items[idx + 1];
      // 可用高含與下一項的間隔（不侵入下一項字形），譯文換行有地方放
      var availBottom = next ? next.lines[0].y + (next.lines[0].size || size) + size * 0.15
        : Math.min(bottom, block.y != null ? block.y : bottom);
      var lh = ls.length > 1
        ? Math.round(((ls[0].y - ls[ls.length - 1].y) / (ls.length - 1)) / size * 100) / 100
        : (block.lineHeight || 1.3);
      if (!(lh >= 1 && lh <= 2.2)) lh = block.lineHeight || 1.3;
      return {
        x: ls[0].x, y: Math.min(bottom, availBottom),
        w: Math.max(40, right - ls[0].x),
        h: Math.max(size * 1.25, top - Math.min(bottom, availBottom)),
        fontSize: size, lineHeight: lh,
        bold: ls.every(function (l) { return l.bold; }),
        italic: ls.every(function (l) { return l.italic; }),
        lines: ls.map(function (l) { return { x: l.x, y: l.y, w: l.w, size: l.size || size }; }),
        text: ls.map(function (l) { return String(l.text).trim(); }).join(' ')
      };
    });
  }

  /* 圖片/掃描頁翻譯（wang 實機：圖片型報價單翻俄文被擋）：
     OCR 詞（PDF 座標、y 為詞底）轉文字層 item 格式供 groupTextBlocks
     分段；與既有文字層重疊的詞丟棄，避免同一句翻兩次。低信心雜訊
     （conf<25 且長度<=2）丟棄，數字/金額保留。 */
  function ocrWordsToTranslateItems(words, existingItems) {
    var exist = (existingItems || []).map(function (it) {
      var size = Math.abs((it.transform || [])[3]) || it.height || 12;
      return { x: it.transform[4], y: it.transform[5], w: it.width || 0, h: size };
    });
    return (words || []).filter(function (w) {
      if (!w || !String(w.text || '').trim() || !(w.w > 0) || !(w.h > 0)) return false;
      var conf = w.confidence == null ? 100 : w.confidence;
      if (conf < 25 && String(w.text).trim().length <= 2 &&
          !/[0-9]/.test(w.text)) return false;
      return !exist.some(function (e) {
        var ix = Math.min(w.x + w.w, e.x + e.w) - Math.max(w.x, e.x);
        var iy = Math.min(w.y + w.h, e.y + e.h) - Math.max(w.y, e.y);
        return ix > 0 && iy > 0 &&
          ix * iy > 0.4 * Math.min(w.w * w.h, Math.max(1, e.w * e.h));
      });
    }).map(function (w) {
      var size = Math.max(7, w.h * 0.9);
      return { str: String(w.text).trim(), width: w.w, height: w.h,
        transform: [size, 0, 0, size, w.x, w.y], fontName: '',
        ocr: true, confidence: w.confidence };
    });
  }
  /* 視覺模型辨識圖片文字：固定 JSON 行清單（文字＋0-1000 正規化框，
     左上原點），程式驗證後轉 PDF 座標 item；座標不合法整行丟棄，
     不讓模型自由畫圖。 */
  function buildVisionOcrMessages() {
    return [
      { role: 'system', content: '你是圖片文字辨識器。只回 JSON，不要說明。' },
      { role: 'user', content: '辨識圖片中全部可見文字，逐行列出。' +
        '回傳格式：{"lines":[{"text":"原文","x":左,"y":上,"w":寬,"h":高}]}，' +
        'x/y/w/h 為 0 到 1000 的整數（圖片左上為原點）。' +
        '不要翻譯、不要改寫、不要漏掉數字與金額；看不清的字照最接近的寫。' }
    ];
  }
  function parseVisionOcrItems(reply, pageW, pageH) {
    var m = String(reply || '').match(/\{[\s\S]*\}/);
    if (!m) return [];
    var data;
    try { data = JSON.parse(m[0]); } catch (e) { return []; }
    var lines = Array.isArray(data) ? data : (data.lines || []);
    return lines.filter(function (l) {
      return l && String(l.text || '').trim() &&
        [l.x, l.y, l.w, l.h].every(function (v) {
          return isFinite(v) && v >= 0 && v <= 1000; }) && l.w > 0 && l.h > 0;
    }).map(function (l) {
      var w = l.w / 1000 * pageW, h = l.h / 1000 * pageH;
      var size = Math.max(7, h * 0.9);
      return { str: String(l.text).trim(), width: w, height: h,
        transform: [size, 0, 0, size, l.x / 1000 * pageW,
          pageH - (l.y + l.h) / 1000 * pageH],
        fontName: '', ocr: true, vision: true };
    });
  }
  var api = { ACTIONS: ACTIONS, MAX_ACTIONS: MAX_ACTIONS,
    validatePlan: validatePlan, parsePlan: parsePlan, localPlan: localPlan,
    describeAction: describeAction, buildMessages: buildMessages,
    repairMessages: repairMessages, schemaText: schemaText,
    isTranslatable: isTranslatable, chunkSegments: chunkSegments,
    normalizeTranslateTarget: normalizeTranslateTarget,
    emptyTranslateMessage: emptyTranslateMessage,
    buildTranslateMessages: buildTranslateMessages,
    parseTranslations: parseTranslations, fitFontSize: fitFontSize,
    cleanTranslateText: cleanTranslateText,
    validateTranslation: validateTranslation,
    splitTranslateBlock: splitTranslateBlock,
    estimateWidth: estimateWidth,
    expandKeywords: expandKeywords, synonymsOf: synonymsOf,
    fuzzySearchText: fuzzySearchText, fuzzyRelaxNote: fuzzyRelaxNote,
    buildSearchItems: buildSearchItems,
    normalizeKeyword: normalizeKeyword, FUZZY_LEVELS: FUZZY_LEVELS,
    wrapTranslateText: wrapTranslateText,
    planTranslateLayout: planTranslateLayout,
    planTranslateLayouts: planTranslateLayouts,
    ocrWordsToTranslateItems: ocrWordsToTranslateItems,
    buildVisionOcrMessages: buildVisionOcrMessages,
    parseVisionOcrItems: parseVisionOcrItems };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.AgentCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
