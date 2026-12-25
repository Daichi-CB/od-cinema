# OD CINEMA — Кино ертөнц эндээс эхэлнэ.

Монгол хэл дээрх AI-тай кино стриминг платформ: кино үзэх, хайх, байршуулах, Premium эрх (3,000₮ / 30 хоног), QPay · карт · дансны шилжүүлэг, бүрэн админ самбар.

## Ажиллуулах

```bash
npm install          # ганц dependency: @anthropic-ai/sdk
cp .env.example .env # шаардлагатай түлхүүрүүдээ бөглөнө (бүгд заавал биш)
npm start            # http://localhost:3000
npm test             # end-to-end acceptance тест (тусдаа түр DB дээр)
```

Node.js 22.13+ шаардлагатай (суулгасан `node:sqlite` ашиглана). Анх асаахад супер админ үүсч, нууц үг нь консол болон `storage/ADMIN_PASSWORD.txt`-д бичигдэнэ (эсвэл `.env`-д `ADMIN_EMAIL`/`ADMIN_PASSWORD` өгнө).

## Архитектур

| Давхарга | Шийдэл |
|---|---|
| Frontend | Build-гүй ES module SPA (`public/js`), өөрийн design system (`public/css/app.css`), Lucide icons, Noto Sans + Unbounded (кирилл) |
| Backend | Node.js `http` + REST API (`server/`), session cookie (HttpOnly, SameSite), CSRF token, role-based access |
| Database | SQLite (`storage/odcinema.db`), FK, index, unique constraint — `server/db.js` дотор schema + seed |
| Video | Chunked/resumable upload, signed хугацаатай URL, HTTP Range, FFmpeg → HLS (суусан бол), hls.js player |
| AI | Claude (`@anthropic-ai/sdk`), structured JSON; key байхгүй бол Монгол түлхүүр үгийн parser |

Техникийн даалгавар Laravel + MySQL санал болгосон ч энэ машинд PHP/MySQL суугаагүй тул ижил боломжтойгоор Node.js + SQLite ашигласан. Schema нь энгийн SQL тул MySQL руу шилжүүлэхэд хялбар.

```
server/  server.js (HTTP, static, SEO <head>)  router.js  db.js (schema+seed)  lib.js (auth, RBAC, artwork)
         api.js (catalog, auth, users, upload)  media.js (uploads, stream, HLS)  ai.js  payments.js  admin.js  test.js
public/  index.html  css/app.css  js/{app,core,account,player,upload,pay,admin,i18n}.js  logo.svg
storage/ (gitignore) DB, видео, зураг, хадмал, баримт, HLS
```

## Юу бүрэн ажилладаг, юу тохиргоо шаарддаг

| Хэсэг | Төлөв |
|---|---|
| Бүртгэл, нэвтрэх, профайл, нууцлалын тохиргоо, жагсаалт, like, үнэлгээ, сэтгэгдэл/хариулт/report, мэдэгдэл | ✅ ажиллана |
| Хайлт, autocomplete, шүүлтүүр, эрэмбэ, хуудаслалт, жанр, Монгол/AI кино хуудас, SEO (title/OG/JSON-LD/sitemap) | ✅ |
| Кино upload (chunked, pause/resume/cancel/retry), approval (Pending/Approved/Rejected + шалтгаан), цуврал/анги, хадмал (.vtt/.srt) | ✅ |
| Video player: HLS/MP4, чанар, хурд, хадмал, PiP, fullscreen, keyboard, resume, дараагийн анги, mobile double-tap | ✅ |
| Premium эрх, хугацаа дуусах, 3/1 хоногийн өмнөх мэдэгдэл, дансны шилжүүлэг + админ баталгаажуулалт | ✅ |
| CINE AI (Claude) | `ANTHROPIC_API_KEY` хэрэгтэй. Байхгүй бол дүрэмд суурилсан хайлт/зөвлөмж ажиллана |
| QPay | `QPAY_CLIENT_ID/SECRET/INVOICE_CODE` хэрэгтэй. Байхгүй бол **DEMO MODE**, төлбөр үүсэхгүй. Callback: `{PUBLIC_URL}/api/payments/qpay/callback` |
| Банкны карт | Stripe hosted checkout adapter (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`). Монголын банкны gateway (Голомт, Хаан г.м.) ашиглах бол тухайн банкны merchant API-аар `payments.js` дотор адил adapter нэмнэ |
| Имэйл | `RESEND_API_KEY` + `MAIL_FROM`. Байхгүй бол серверийн log-д бичнэ |
| HLS / thumbnail | FFmpeg суусан бол автоматаар. Байхгүй бол эх MP4-өөр (Range-тэй) тоглуулна |

## Аюулгүй байдал (товч)
scrypt password hash · HttpOnly session + CSRF token + Origin шалгалт · бүх SQL prepared statement · бүх HTML escape + CSP · rate limit (login, register, AI, upload, checkout) · файлын төрөл/хэмжээ/magic-byte шалгалт · видеог зөвхөн HMAC-гаар гарын үсэг зурсан хугацаатай URL-аар · админ эрхийг сервер талд шалгана · audit log · үнийг сервер тооцно · төлбөр зөвхөн provider-ийн баталгаа эсвэл админы шалгалтаар идэвхжинэ, давхар идэвхжихгүй (UNIQUE + transaction).

## Демо контент
Sintel, Tears of Steel, Big Buck Bunny, Elephants Dream — Blender Foundation-ий CC BY лицензтэй кино (archive.org-оос). Бусад нь "Демо" тэмдэглэгээтэй зохиомол бүтээл, жишээ видео ашигласан. Постер, background зургууд серверт үүсгэгддэг өвөрмөц SVG. Үнэлгээ, үзэлтийн тоо 0-ээс эхэлж, зөвхөн бодит хэрэглэгчийн үйлдлээр өснө. Админ самбараас устгаж болно.

## GitHub Pages статик демо

GitHub Pages сервер ажиллуулдаггүй тул тэнд **зөвхөн үзэх горимтой демо** байрлана: нүүр, кино хайх/шүүх, жанр, дэлгэрэнгүй, тоглуулагч, CINE AI (дүрмийн хайлт). Нэвтрэх, үнэлгээ, сэтгэгдэл, upload, төлбөр, админ нь «сервер шаардлагатай» гэсэн тайлбар харуулна.

- `npm run build:static` → `dist/` (BASE_PATH-аар зам тохируулна, анхдагч `/od-cinema`; root домэйнд `BASE_PATH=""`).
- Build нь түр сан үүсгээд жинхэнэ серверийн route-уудыг зочноор дуудаж `dist/data.json`-д хадгална; `public/js/static.js` браузерт `/api` дуудлагад тэр файлаас хариулна.
- `main` руу push хийхэд `.github/workflows/pages.yml` тест ажиллуулж, build хийгээд Pages руу байршуулна.
- Одоогоор GitHub Actions данс түгжигдсэн тул workflow-г унтраасан; Pages нь `gh-pages` салбараас үйлчилнэ. Шинэчлэх: `npm run build:static`, дараа нь `dist/`-ийн агуулгыг `gh-pages` салбар руу push хийнэ. Actions сэргэвэл workflow-г асааж, Pages-ийн source-ийг «GitHub Actions» болгоно.

## Серверт байршуулах (бүрэн платформ)

Ubuntu 22.04/24.04 сервер (Oracle Cloud Free, Vultr, Hetzner; x86 эсвэл ARM) дээр домэйны `A` бичлэгийг серверийн IP руу заагаад:

```bash
curl -fsSL https://raw.githubusercontent.com/Daichi-CB/od-cinema/main/deploy/setup.sh | sudo bash -s -- таны-домэйн.com
```

Node 24, FFmpeg, Caddy (HTTPS автоматаар), systemd service, firewall (80/443), fail2ban, автомат аюулгүй байдлын шинэчлэлт, өдөр бүрийн сангийн нөөц (`/opt/odcinema/storage/backups`, 14 хоног) тохируулна. Супер админы нууц үгийг төгсгөлд нь нэг удаа хэвлэнэ. Дахин ажиллуулбал кодыг шинэчилнэ (`.env`, сан, файлууд хадгалагдана). Нөөцийг үе үе серверээс гадагш татаж хадгалаарай.

## Production
`PUBLIC_URL`-д https домэйн өгвөл cookie `Secure` болно. Nginx/Caddy reverse proxy ард ажиллуулж, `storage/`-ийг backup хийнэ. Олон instance ажиллуулах бол rate limit-ийг Redis руу, SQLite-г MySQL/PostgreSQL руу шилжүүлнэ.
