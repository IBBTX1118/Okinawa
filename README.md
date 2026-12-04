# 沖繩動態行程 PWA

這是一個可離線使用、可安裝到手機主畫面的純靜態旅遊行程網站。每趟旅程各自部署；下一趟旅程可複製本專案後替換資料與素材。

## 專案結構

```text
index.html                 頁面結構與各功能視窗
itinerary-data.js          旅程設定、每日行程、清單與功能開關
js/app.js                  介面與行程互動
js/maps.js                 Google Maps 名稱／Place ID 導航
js/storage.js              旅程資料隔離、遷移、備份與還原
css/input.css              Tailwind 輸入檔
css/app.css                編譯後的正式 CSS
css/custom.css             專案客製樣式
service-worker.js          離線骨架與按需圖片快取
scripts/validate-trip.js   行程資料驗證
scripts/smoke-test.js      儲存與導航 smoke test
vendor/leaflet/            本地 Leaflet 檔案
```

## 建立下一趟旅程

1. 複製整個專案資料夾。
2. 修改 `itinerary-data.js` 的 `meta.tripId`，例如 `tokyo-2027`。部署後不要再任意變更，否則本機資料會視為另一趟旅程。
3. 更新 `meta.version`，並同步修改 `index.html` 的 `itinerary-data.js?v=...`。
4. 替換 `days`、`defaultChecklists`、圖片、標題與 `manifest.json`。
5. 修改 `service-worker.js` 的 `TRIP_ID` 與 `CACHE_VERSION`。
6. 執行 `pnpm run check`，確認後再部署。

## 行程站點導航欄位

```js
{
  id: "d1-1",
  name: "畫面顯示名稱",
  googleMapsQuery: "Google 地圖中的正式日文店名或景點名",
  googleMapsTravelMode: "driving",
  googleMapsPlaceId: "選填：Google Places 正式 Place ID"
}
```

不要在資料檔中保存經緯度導航 URL。程式會統一使用名稱搜尋；有正式 Place ID 時會自動帶入，沒有時使用 `googleMapsQuery`。

## 功能開關

可在 `itinerary-data.js > meta.features` 開關：

- `weather`
- `interactiveMap`
- `diningGuide`
- `checklist`
- `taxFreeGuide`
- `drivingGuide`
- `currencyConverter`
- `customStops`
- `backupRestore`

製作非日本行程時，可先關閉 `taxFreeGuide` 與 `drivingGuide`，再替換對應內容。

## 開發與驗證

需要 Node.js 與 pnpm。

```bash
pnpm install
pnpm run build:css
pnpm run validate
pnpm test
pnpm run check
```

`pnpm run check` 會重新編譯 CSS，檢查日期與星期、站點 ID、圖片、座標、Google Maps 欄位、版本與 Service Worker 設定，最後執行儲存隔離及導航 smoke test。

## 離線與備份

- Service Worker 只預先快取必要頁面骨架，避免第一次開啟就下載所有照片。
- 使用旅行工具箱的「下載完整離線行程」可將行程圖片一次保存。
- 「匯出備份」會下載此趟旅程的 JSON；「匯入備份」只接受相同 `tripId` 的備份。
- 不同旅程使用 `travel:<tripId>:` 命名空間，不會共用筆記、清單或預約資料。
- Service Worker 只清除相同旅程前綴的舊快取，不會刪除同網域其他旅程。

## 部署

本專案不需要伺服器端程式，可直接部署到 GitHub Pages。請提交編譯後的 `css/app.css`、`vendor`、WebP 圖片與所有根目錄檔案。部署完成後建議開啟一次網站，確認 Service Worker 更新，再視需要下載完整離線行程。
