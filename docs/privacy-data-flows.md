# Privacy data-flow inventory and policy draft

Status: DRAFT for owner review. Tracks issue #192. Docs only; no behaviour was changed.
Inventory built from code at commit `518aaf2` (origin/main, 2026-12-27). Line numbers refer to that commit.

This is an engineering inventory and a draft text, not legal advice. The draft policy
text in section 4 must be reviewed by the owner (ideally by a lawyer) before it is
published. Publishing a policy change is the owner's action.

Legend: **VERIFIED** = read in code in this repo. **UNVERIFIED** = not documented in any repo or not checkable
from code (vendor terms, hosting details, dashboards). Do not treat UNVERIFIED items as facts.

## 1. Where the policy text lives today

| Location | What it is | Says |
|---|---|---|
| `money-flow-frontend/src/components/PrivacyPolicy.tsx` (route `/privacy`, `src/App.tsx`) | The canonical hosted policy, effective 27 March 2026. TSX, hard-coded English only. | "never shared"; "We do not sell or share your data with third parties for any purpose"; names Anthropic only for receipt images and the weekly narrative; names Railway + MongoDB as hosting. |
| `money-flow-mobile/store-assets/privacy-policy.md` | Older, shorter copy kept with store assets. | "We do not share your data with third parties"; "We do not use analytics or crash reporting services"; names no AI provider at all. |
| `money-flow-mobile/store.config.json` (lines 14, 38) | Store listing privacy URL | `https://money-flow-frontend-ten.vercel.app/privacy` |
| `money-flow-mobile/app/(tabs)/settings.tsx:58` | In-app "Privacy Policy" link | `https://money-flow.app/privacy` (a different host from the store listing; which one is live is UNVERIFIED) |
| `money-flow-mobile/app.json` | Apple privacy manifest | Only required-reason API entries; no data-collection declarations found. App Store / Play "data safety" answers are not in any repo (UNVERIFIED). |

No i18n/translation file holds the policy. The app is used in English and Traditional Chinese (the AI prompts handle
Cantonese and Traditional Chinese input, `src/utils/aiParseTransaction.ts:15-16`, `src/routes/receipts.ts:46`), but the policy is English only.

## 2. Outbound data-flow inventory (from code)

"Optional" = the user can avoid the flow by not using the feature. **No flow has a consent flag or opt-out**
(grep for consent / opt-out / aiEnabled in `src/` returns nothing). Vendor retention and training terms are
UNVERIFIED for every row because no repo documents them.

| # | Vendor | Trigger (endpoint) | Evidence | Data sent | Personal / financial? | Optional? | Vendor retention / training |
|---|---|---|---|---|---|---|---|
| 1 | Groq (Llama `llama-3.3-70b-versatile`) | `POST /api/chat/money-assistant` | `src/routes/chat.ts:103-110`; context built at `:12-57` | Per-category totals for last 90 days, **top 5 merchant/description names with amounts** (from `item`/`description` free text, `:25-34`), current-month budget limits vs spent, and the user's question (max 500 chars) | Yes: spending amounts, merchant names, budgets, free-text question | Yes (only if the feature is used) | UNVERIFIED |
| 2 | Groq (same model) | `POST /api/transactions/parse-text` (AI fallback only when the regex parser has low confidence or misses a critical field) | `src/utils/aiParseTransaction.ts:46-58`; fallback gate `src/utils/parseTransactionText.ts:318-336`; route `src/routes/transactions.ts:10-36` | The raw text the user typed (e.g. "coffee 4.50 at Starbucks with Amy") plus today's date context. May contain merchants, amounts and friend names | Yes: free text can contain names and amounts | Partly: the user cannot tell whether a given input will fall back to AI | UNVERIFIED |
| 3 | Anthropic (`claude-sonnet-4-6`) | `POST /api/import/statement` | `src/routes/import.ts:190-235`, route `:335-352` | **The entire uploaded bank / credit-card statement (PDF or image, up to 10 MB), base64**, plus an extraction prompt. A real statement normally shows name, address, account/card number, balances and every transaction | Yes, high sensitivity | Yes (only if the feature is used) | UNVERIFIED. Server keeps the file in memory only (`multer.memoryStorage`, `import.ts:172-173`); extracted rows are returned to the client and only saved if the user applies them |
| 4 | Anthropic (`claude-haiku-4-5-20251001`) | `POST /api/receipts/scan` | `src/routes/receipts.ts:111-139`; memory storage `:26-27` | The receipt image (base64) and extraction prompt | Yes: merchant, items, totals, possibly last-4 card digits | Yes | UNVERIFIED. Backend does not persist the image (code) |
| 5 | Anthropic (`claude-haiku-4-5-20251001`) | `POST /api/insights/weekly-pulse/generate` (user triggered) | `src/routes/insights.ts:84-113`, handler `:151-185` | Week stats: total spend, 4-week average and % change, top category, busiest weekday, **description and amount of the single largest purchase** (`:55-66`), transaction count | Yes. The current policy calls this "anonymised aggregate statistics (totals and category names, no personal identifiers)", but the largest-purchase description is free text from the user | Yes | UNVERIFIED |
| 6 | Expo Push service (`exp.host`) | Jobs: budget alert, unusual-spending, weekly summary | `src/utils/pushNotifications.ts:27,56-65`; payload text in `src/jobs/budgetAlertPush.ts:80-96`, `unusualSpendingPush.ts:92-97`, `weeklySummaryPush.ts:76-84` | The device's Expo push token and a notification title/body containing amounts, category names, budget limits, and (unusual-spending) the transaction description | Yes: financial amounts and merchant text appear in the push body | Yes if the user does not enable push (token stored in `User.expoPushToken`, `src/models/User.ts:29,59`) | UNVERIFIED. Push also transits Apple/Google notification services (not in code) |
| 7 | Telegram Bot API (`api.telegram.org`) per-user digests | Weekly digest and monthly summary jobs | `src/utils/telegram.ts:4-30`; messages built in `src/utils/weeklyDigest.ts:113-141`, `src/utils/monthlySummary.ts:141-179` | Chat id from `User.telegramChatId` and a message with totals, transaction counts, top categories, over-budget categories | Yes: aggregate amounts | Yes in effect: no route in `src/routes/` sets `telegramChatId`, so it only fires for users whose record was populated some other way (how, UNVERIFIED) | UNVERIFIED |
| 8 | Telegram Bot API, operator channel | Cost alerts | `src/utils/alerts.ts:103-130` | Operator `TELEGRAM_CHAT_ID`; AI-spend alert text | No user data found (AI token cost figures) | n/a | n/a |
| 9 | Frankfurter FX API (`api.frankfurter.app`) | Exchange-rate refresh (cached 6 h in MongoDB) | `src/utils/exchangeRates.ts:4,18` | Nothing user-specific (fixed `?from=USD` query) | No (server IP only) | n/a | n/a |
| 10 | Sentry | Unhandled errors and 20% trace sampling in production, only if `SENTRY_DSN` is set | `src/instrument.ts:3-9`, `src/app.ts:102` | Error stack traces, request metadata, performance traces. `sendDefaultPii: false` so IP/cookies/user are not attached by default. Request bodies are not explicitly scrubbed in code (not verified) | Possibly incidental. Whether DSN is set in production is UNVERIFIED | Not user-optional | UNVERIFIED |
| 11 | Google (sign-in) | `POST /auth/google` | `src/routes/auth.ts:140-141` | The Google ID token sent for verification (via `google-auth-library`) | Account identifier / email | Yes (alternative: email + password) | Google's own terms |
| 12 | Apple (sign-in) | `POST /auth/apple` | `src/routes/auth.ts:201` | The Apple ID token verified against Apple | Account identifier / email | Yes | Apple's own terms |
| 13 | Database and hosting | All data | `src/app.ts:42`, `src/db.ts:25`, `fly.toml` (`app = money-flow-backend`, region `sjc`), `README.md:69,87` | Everything the user stores: email, password hash, transactions, budgets, goals, accounts, net worth, contacts (names, emails), tags, etc. | Yes | No | UNVERIFIED. MongoDB host/provider is not in the repo. |

### Discrepancies between policy text and code

1. "Never shared" / "do not share ... with third parties" is contradicted by rows 1-7 above.
2. Groq (rows 1-2) is not named anywhere. Anthropic is named only for receipts and the weekly narrative; the
   statement scan (row 3) is not disclosed and is the most sensitive flow.
3. The weekly narrative is described as "no personal identifiers", but it includes the largest purchase's free-text description (row 5).
4. "We do not use third-party analytics" is true for analytics SDKs (none found), but Sentry (error tracking) is in use and not listed. The mobile copy says "no crash reporting services", which is wrong if `SENTRY_DSN` is set in production (UNVERIFIED).
5. Hosting: the web policy says Railway; the repo deploys to Fly.io (`fly.toml`, `README.md:69`). `CLAUDE.md` still says Railway. Which is current for production is UNVERIFIED; the policy must match reality.
6. Deletion: the policy says Delete Account "permanently removes all your data". `DELETE /auth/account` (`src/routes/auth.ts:245-295`) deletes expenses, templates, recurring, goals, accounts, net worth, weekly pulses, alerts, item prices, friendships and the user, but **not `Tag` or `Contact` records** (`src/models/Tag.ts`, `src/models/Contact.ts`; contacts hold names and emails). It also **refuses OAuth-only accounts** (`auth.ts:269-272`: "OAuth-only accounts cannot be deleted with password confirmation"), so Google/Apple users have no self-service deletion. Recommend separate follow-up bug issues (not changed here).
7. Policy "Contact" tells users to open a public GitHub issue to request deletion. Publicly posting identifying information is a poor channel; a private contact (email) is recommended. The owner must supply it.
8. `store-assets/privacy-policy.md` and `PrivacyPolicy.tsx` disagree with each other, and the store listing and the in-app link point at different hosts (see section 1).
9. Backups: the policy describes an iCloud / Google Drive backup feature. It is not in this backend; verify in the mobile repo (UNVERIFIED here).

### Opt-out status

No opt-out or consent mechanism exists in the backend. The only way to avoid a flow is to not use the feature
(statement scan, receipt scan, money assistant, weekly pulse) or to not enable push. Natural-language input
(row 2) falls back to Groq automatically with no signal to the user. A follow-up issue for a per-feature consent
toggle is opened separately (see the PR description).

## 3. Facts the owner must confirm before publishing

- Which hosting provider and region run the API and the MongoDB database today (Fly.io sjc vs Railway; MongoDB Atlas or other).
- Whether `SENTRY_DSN` is set in production and what Sentry plan/region is used.
- Anthropic and Groq account settings: retention, zero-data-retention, training use for API data (UNVERIFIED; check each vendor's current terms and the account's settings; do not copy from this document).
- Whether any user has a `telegramChatId` and how it was set.
- The private contact address for privacy requests, the governing law and jurisdiction wording, and age limit (the current text says 13; check what applies).
- Which privacy URL is live (`money-flow.app/privacy` vs the vercel URL) and align store listings and the in-app link.
- App Store "App Privacy" and Google Play "Data safety" declarations: update to match section 2 (not in any repo).

## 4. Draft replacement text (for owner / lawyer review, not published)

Paste target: `money-flow-frontend/src/components/PrivacyPolicy.tsx` (the hosted `/privacy` page; requires a
frontend PR and deploy by the owner's process), and replace `money-flow-mobile/store-assets/privacy-policy.md` with the
same content. These files live in other repos and were deliberately not edited here. Items in `[brackets]` are
placeholders the owner must fill or confirm. Statements that depend on UNVERIFIED facts are marked.

### 4.1 English

> **Who receives your data (service providers)**
>
> We do not sell your data and we do not use it for advertising. To run the App we use the following service providers (processors), who handle data on our behalf:
>
> - **Hosting and database:** [Fly.io / Railway - CONFIRM] and [MongoDB host - CONFIRM] store your account and financial records.
> - **AI providers:** when you use an AI feature, the content described below is sent to an AI provider to produce the result:
>   - **Anthropic** processes (a) bank or credit-card statement files you upload to "Import statement" - the whole file, which may include your name, account numbers, balances and all transactions; (b) receipt photos you scan; and (c) the weekly summary statistics used to write your weekly narrative (totals, categories, and the description of your largest purchase).
>   - **Groq** processes (a) your questions to the money assistant together with a summary of your last 90 days of spending (category totals, up to five merchant or description names with amounts, and budget limits); and (b) text you type for quick transaction entry when our built-in parser cannot read it.
> - **Error monitoring:** [Sentry - CONFIRM that it is enabled] receives technical error reports (it is configured not to collect IP addresses or user details by default).
> - **Notifications:** if you enable push notifications, notification text (which can include amounts, category names and merchant descriptions) is delivered through Expo's push service and Apple or Google. [Telegram - include only if users can link Telegram] If you link Telegram, summary messages are delivered through Telegram.
> - **Sign-in:** if you use Google or Apple sign-in, we send the sign-in token back to Google or Apple to verify it.
> - **Exchange rates:** we fetch public exchange rates from Frankfurter; no personal data is sent.
>
> **AI features are optional.** If you never use statement import, receipt scanning, the money assistant, quick text entry fallback, or the weekly narrative, that content is not sent to AI providers. [CURRENT LIMITATION: there is currently no setting to switch these features off individually, and quick text entry may automatically use an AI provider when needed. We plan to add a per-feature choice. Remove this sentence only once the setting exists.] We do not store the uploaded statement or receipt files on our servers after processing. [UNVERIFIED: AI providers may keep API inputs for a period under their own terms; state the actual retention and training position after checking each provider's current terms and account settings.]
>
> **Retention and deletion.** We keep your data while your account is active. You can delete your account in Settings, which removes your transactions, budgets, goals, accounts, net-worth records and profile from our servers. [CURRENT LIMITATION: the code does not yet delete saved tags and contacts, and accounts created only with Google or Apple sign-in cannot yet self-delete; until fixed, state: "contact us at [private email] and we will delete it".] Data already held by service providers is handled under their retention terms, and backups may persist for [N days - CONFIRM].
>
> **Contact.** For privacy questions or deletion requests, contact [private email - OWNER TO PROVIDE]. Please do not post personal financial details in a public issue.

### 4.2 Traditional Chinese (machine-drafted; needs native review, Hong Kong wording)

> **誰會收到你的資料(服務供應商)**
>
> 我們不會出售你的資料,亦不會將資料用於廣告。為了運作本應用程式,我們使用以下服務供應商(代我們處理資料):
>
> - **主機及資料庫:**[Fly.io / Railway - 待確認]及[MongoDB 主機 - 待確認]儲存你的帳戶及財務紀錄。
> - **人工智能(AI)供應商:**當你使用 AI 功能時,下列內容會傳送予 AI 供應商以產生結果:
>   - **Anthropic** 處理:(a) 你在「匯入月結單」上載的銀行或信用卡月結單檔案,即整份檔案,可能包括你的姓名、帳戶號碼、結餘及全部交易;(b) 你掃描的收據相片;(c) 用作撰寫每週摘要的統計資料(總額、類別及最大一筆消費的描述)。
>   - **Groq** 處理:(a) 你向理財助手提出的問題,連同你最近 90 日開支摘要(各類別總額、最多五個商戶或描述名稱連金額,以及預算上限);(b) 當內置解析器無法讀取時,你在快速記帳輸入的文字。
> - **錯誤監察:**[Sentry - 待確認是否啟用]接收技術錯誤報告(預設設定為不收集 IP 位址或使用者資料)。
> - **通知:**若你開啟推送通知,通知內容(可能包含金額、類別名稱及商戶描述)會透過 Expo 推送服務及 Apple 或 Google 傳送。[Telegram - 只在使用者可連結 Telegram 時保留]若你連結 Telegram,摘要訊息會透過 Telegram 傳送。
> - **登入:**若你使用 Google 或 Apple 登入,我們會將登入憑證傳回 Google 或 Apple 驗證。
> - **匯率:**我們從 Frankfurter 取得公開匯率,不會傳送個人資料。
>
> **AI 功能屬可選。** 若你從不使用月結單匯入、收據掃描、理財助手、快速輸入的 AI 後備解析或每週摘要,相關內容不會傳送予 AI 供應商。[現時限制:目前未有設定可逐項關閉這些功能,而快速輸入在需要時可能自動使用 AI 供應商。我們計劃加入逐項選擇。設定推出後才可刪去此句。]處理完成後,我們不會在伺服器保留你上載的月結單或收據檔案。[未核實:AI 供應商可能按其條款保留 API 輸入一段時間;請在查閱各供應商現行條款及帳戶設定後,填寫實際保留及訓練安排。]
>
> **保留及刪除。** 帳戶有效期間我們會保留你的資料。你可在「設定」刪除帳戶,即從我們的伺服器移除你的交易、預算、目標、帳戶、淨資產紀錄及個人檔案。[現時限制:程式尚未刪除已儲存的標籤及聯絡人;只以 Google 或 Apple 登入建立的帳戶暫時不能自行刪除。修正前請寫明:「請聯絡 [私人電郵],我們會為你刪除」。]服務供應商已持有的資料按其保留條款處理,備份可能保留 [N 日 - 待確認]。
>
> **聯絡我們。** 如有私隱查詢或刪除要求,請聯絡 [私人電郵 - 由負責人提供]。請勿在公開 issue 內張貼個人財務資料。

### 4.3 Notes on the draft

- It states only what the code shows (flows, fields) and marks every vendor-side or hosting claim as to-confirm.
- It deliberately does not claim "anonymised", "never shared" or "permanently removes all your data", because the code does not support them yet.
- Jurisdiction-specific content (for example Hong Kong PDPO, GDPR, CCPA/PIPEDA, cross-border transfer notices, a legal basis, user rights wording) is not drafted. That needs the owner / a lawyer.

## 5. Suggested remediation (not done in this PR)

1. Per-feature AI-processing consent flag with server enforcement (follow-up issue).
2. Minimise payloads: drop merchant free text from the assistant context; remove the largest-purchase description from the weekly pulse; redact account numbers from statements where feasible.
3. Fix account deletion to include `Tag` and `Contact` and to support OAuth-only accounts.
4. Align the three policy locations (web TSX, mobile md, store URLs) and update store privacy declarations.
5. Record confirmed vendor retention / zero-retention settings in `PRODUCT.md` once verified.
