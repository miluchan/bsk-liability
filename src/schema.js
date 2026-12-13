/**
 * 商業責任保險 B2B 報價 資料表（與住火系統共用 Neon 資料庫，表名前綴 lb_）
 * /api/init 可重複執行
 */
const PRODUCTS = [
  // code, 名稱, 樣板, 費率群組, 開放報價, 限定行業
  ['PL01', '營業處所公共意外責任保險', 'A', 'PL', true, null],
  ['PL02', '公寓大廈公共意外責任保險（管委會）', 'A', 'PL', true, ['P03']],
  ['PL03', '餐飲商鋪公共意外責任保險', 'A', 'PL', true, ['P21']],
  ['PL04', '旅館業、民宿責任保險', 'A', 'PL', true, ['P22']],
  ['PL05', '觀光遊樂業責任保險', 'A', 'PL', true, ['P42']],
  ['PL06', '電子遊戲場業公共意外責任保險', 'A', 'PL', true, ['P32']],
  ['PL07', '工廠危險物品公共意外責任保險', 'A', 'PL', true, ['P51']],
  ['PL08', '加油站、瓦斯行公共意外責任保險', 'A', 'PL', true, ['P33', 'P35']],
  ['EL01', '電梯意外責任保險', 'A', 'EL', true, null],
  ['EM01', '僱主意外責任保險', 'B', 'EM', true, null],
  ['EM02', '僱主補償契約責任保險', 'B', 'EC', true, null],
  ['EM03', '超額僱主意外責任保險', 'B', 'XE', true, null],
  ['PR01', '產品責任保險', 'C', 'PR', true, null],
  ['PO01', '意外污染責任保險', 'C', 'PO', true, null],
  ['CA01', '營繕承包人意外責任保險', 'D', 'CA', true, null],
  ['AE01', '建築師、技師及消防師（士）專業責任保險', 'D', 'AE', true, null],
  ['MD01', '醫師業務責任保險', 'E', 'MD', true, null],
  ['CP01', '會計師責任保險', 'E', 'CP', true, null],
  ['LW01', '律師責任保險', 'E', 'LW', true, null],
  ['AG01', '保險代理人經紀人專業責任保險', 'E', 'AG', true, null],
  ['AD01', '保險公證人專業責任保險', 'E', 'AD', true, null],
  ['TR01', '旅行業責任保險', 'F', 'TR', true, null],
  ['EV01', '活動事件公共意外責任保險', 'F', 'EV', true, null],
  ['MR01', '大眾捷運系統旅客運送責任保險', 'F', 'MR', true, null],
  ['RW01', '鐵路旅客運送責任保險', 'F', 'RW', true, null],
  ['DO01', '董監事及重要職員責任保險', 'G', 'G', true, null],
  ['SG01', '保全業責任保險', 'G', 'G', true, null],
  ['CG01', '商業綜合責任保險', 'G', 'G', true, null],
  ['UM01', '超額責任／傘護式責任保險', 'G', 'G', true, null],
  ['OI01', '石油業責任保險', 'G', 'G', true, null],
  ['PI01', '專業責任保險（一般、資訊服務）', 'G', 'G', true, null],
];

const esc = (s) => String(s).replace(/'/g, "''");
const productRows = PRODUCTS.map(([code, name, tpl, grp, en, inds], i) =>
  `('${code}', '${esc(name)}', '${tpl}', ${grp ? `'${grp}'` : 'NULL'}, ${en}, ${(i + 1) * 10}, ${inds ? `'${JSON.stringify(inds)}'` : 'NULL'})`).join(',\n  ');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS lb_product (
  code        VARCHAR(6)   PRIMARY KEY,
  name        VARCHAR(60)  NOT NULL,
  template    CHAR(1)      NOT NULL,                  -- A 處所／B 人員名冊／C 營業額／D 工程合約／E 專業人員／F 行程人數／G 個案核保
  grp         VARCHAR(4),                             -- 費率群組（見 rating.js／rating2.js）
  enabled     BOOLEAN      NOT NULL DEFAULT FALSE,
  sort        INT          NOT NULL DEFAULT 0,
  industries  JSONB,                                  -- 限定行業代碼；NULL＝不限
  note        VARCHAR(100) NOT NULL DEFAULT ''
);
INSERT INTO lb_product (code, name, template, grp, enabled, sort, industries) VALUES
  ${productRows}
ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, template = EXCLUDED.template, grp = EXCLUDED.grp,
  enabled = EXCLUDED.enabled, sort = EXCLUDED.sort, industries = EXCLUDED.industries;   -- 商品主檔以程式為準

CREATE TABLE IF NOT EXISTS lb_param (                -- 費率參數（版本化）
  id          BIGSERIAL    PRIMARY KEY,
  grp         VARCHAR(6)   NOT NULL,                  -- PL／EL／EM／EC／SHORT／LEGAL
  version     INT          NOT NULL,
  eff_date    DATE,
  status      VARCHAR(4)   NOT NULL DEFAULT '草稿',   -- 草稿／生效／停用
  params      JSONB        NOT NULL,
  note        VARCHAR(100) NOT NULL DEFAULT '',
  created_by  VARCHAR(10)  NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  UNIQUE (grp, version)
);

CREATE TABLE IF NOT EXISTS lb_quote (                -- 報價單
  id          BIGSERIAL    PRIMARY KEY,
  quote_no    VARCHAR(16)  NOT NULL UNIQUE,           -- LQ＋民國年月日＋3 碼
  product     VARCHAR(6)   NOT NULL REFERENCES lb_product(code),
  status      VARCHAR(6)   NOT NULL,                  -- 草稿／可投保／需核保／送核保／已確認／核保通過／拒保／作廢
  agent_type  CHAR(1)      NOT NULL,
  agent_code  VARCHAR(10)  NOT NULL,
  agent_name  VARCHAR(30)  NOT NULL DEFAULT '',
  insured     JSONB        NOT NULL,                  -- 要保人／被保險人
  period_from DATE         NOT NULL,
  period_to   DATE         NOT NULL,
  input       JSONB        NOT NULL,                  -- 保額、自負額、處所／電梯／名冊、附加條款
  result      JSONB        NOT NULL,                  -- 計價結果（含各係數、核保原因）
  premium     NUMERIC(14,0),                          -- 系統報價（需核保＝NULL）
  final_premium NUMERIC(14,0),                        -- 核保後保費
  param_vers  JSONB        NOT NULL DEFAULT '{}',     -- 計價時使用的參數版本
  uw_note     VARCHAR(200) NOT NULL DEFAULT '',
  uw_by       VARCHAR(10)  NOT NULL DEFAULT '',
  uw_at       TIMESTAMPTZ,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS lb_quote_x1 ON lb_quote (agent_code, created_at DESC);
CREATE INDEX IF NOT EXISTS lb_quote_x2 ON lb_quote (status);

CREATE TABLE IF NOT EXISTS lb_quote_log (
  id          BIGSERIAL    PRIMARY KEY,
  quote_id    BIGINT       NOT NULL REFERENCES lb_quote(id),
  action      VARCHAR(10)  NOT NULL,
  note        VARCHAR(200) NOT NULL DEFAULT '',
  user_code   VARCHAR(10)  NOT NULL DEFAULT '',
  at          TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS lb_seq (
  day         CHAR(7)      PRIMARY KEY,
  last        INT          NOT NULL
);

-- 測試案例庫：案例原文（依報價畫面段落撰寫，含 [預期結果]），可由 AI 產生或匯入
CREATE TABLE IF NOT EXISTS lb_test_case (
  id           BIGSERIAL    PRIMARY KEY,
  suite        VARCHAR(40)  NOT NULL DEFAULT '一般',
  name         VARCHAR(120) NOT NULL,
  product      VARCHAR(8),
  body         TEXT         NOT NULL,
  source       VARCHAR(8)   NOT NULL DEFAULT '匯入',   -- 匯入／AI／人工
  status       VARCHAR(4)   NOT NULL DEFAULT '草稿',   -- 草稿（待人工確認）／啟用／停用
  note         VARCHAR(200),
  created_by   VARCHAR(20),
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_by   VARCHAR(20),
  updated_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
  last_run_at  TIMESTAMPTZ,
  last_pass    BOOLEAN,                               -- NULL：沒有預期結果（未設基準）
  last_detail  JSONB
);
CREATE INDEX IF NOT EXISTS lb_test_case_suite ON lb_test_case (suite, status);

-- 測試執行紀錄
CREATE TABLE IF NOT EXISTS lb_test_run (
  id          BIGSERIAL    PRIMARY KEY,
  scope       VARCHAR(80)  NOT NULL,
  params_note VARCHAR(100) NOT NULL DEFAULT '目前生效參數',
  total       INT          NOT NULL,
  passed      INT          NOT NULL,
  failed      INT          NOT NULL,
  nobase      INT          NOT NULL,
  detail      JSONB        NOT NULL,
  run_by      VARCHAR(20),
  run_at      TIMESTAMPTZ  NOT NULL DEFAULT now()
);
`;

module.exports = { SCHEMA, PRODUCTS };
