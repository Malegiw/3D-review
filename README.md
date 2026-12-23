# Review 3D — by Yan Malegi Diardi

App review desain 3D untuk proyek fasilitas Oil & Gas: **plot plan 2D (PDF) → model 3D dengan motion**, import model kontraktor, **clash detection**, **MTO volume**, dan **deliverable list** per project. Jalan di **iPhone, iPad, Android, dan laptop** (PWA — bisa di-install ke home screen).

**Tampilan (v0.16):** tema *Terang* (default), *Gelap* dan *Sistem* (ikut perangkat), bahasa **Indonesia / English**. Ganti di Pengaturan (ikon gir); pilihan tersimpan per perangkat. Tema Cyberpunk lama dipensiunkan: pilihan `cyber` yang tersimpan otomatis dibuka sebagai Gelap.

Arah desain: ruang gambar stasiun pengumpul. Permukaan grafit netral, satu aksen oranye cat lokasi (hi-vis) untuk yang aktif, dipilih, dipantau atau diukur; warna status hanya untuk status. Ciri khasnya *title block*: kode proyek, fase, skala dan koordinat di sel mono bergaris tipis seperti pojok lembar gambar. Kartu proyek dan ringkasan menampilkan **plot plan proyek itu sendiri** sebagai gambar isometrik garis yang skalanya benar dan merespons pointer (pola dari Hairline). Semua aturan tampilan ada di satu file token: `src/styles/app.css`.

Interaksi baru v0.16: baris **Perlu perhatian** di atas (deliverable terlambat, clash terbuka, tertinggal dari rencana; tiap baris membuka tempat perbaikannya), **menu cepat radial** di 3D (tekan lama / klik kanan objek: Perbesar, Isolasi, Sembunyikan, Section box, Properti), **panel samping yang bisa diubah lebarnya** (seret tepi kiri, lebar disimpan), dan **konfirmasi di tempat** untuk hapus proyek, deliverable dan model.

## Fitur v0.3

| Modul | Isi |
|---|---|
| **Project grid** | Banyak project, KPI progress, overdue, open clash. Backup / restore project (`.nexus.zip`, termasuk PDF & model). |
| **Deliverable list** | Doc No, title, discipline, type, rev, **status** (Not started → IFR → IFA → IFC/AFC → As-built, On hold), **review code** A/B/C/D, **plan date & actual date**, PIC, remarks. Weighted progress (IFR 60%, IFA 80%, IFC/AFC 100%), overdue otomatis, filter, import CSV (`,` atau `;`, format tanggal dd/mm/yyyy OK), export **XLSX**. |
| **Plot plan → 3D** | Upload PDF plot plan. Garis vektor (rect, circle, polygon, polyline) dibaca otomatis dari PDF CAD, tag equipment (mis. `T-101`) diambil dari teks di dalam outline. Tap outline → pilih kategori (tank, vessel, equipment, building, pipe rack, foundation, paving, bund wall, pit, pipe, fence, existing) → tinggi & elevasi. "Add all similar" untuk outline identik. PDF hasil scan? Trace manual pakai Rect / Circle / Polygon / Line. **Calibrate** skala dari dimensi yang diketahui. |
| **Motion** | Build-up sinematik: blueprint neon → scan beam → objek naik dari tanah sesuai urutan konstruksi → kamera dari plan view ke orbit. Plus 360° orbit dan fly-through viewpoint. **Record ke video** (MP4/WebM). |
| **Convert NWD / DWFx / SKP** | Langsung dari app: upload → GitHub Actions di repo GitHub kamu → GLB otomatis masuk ke 3D Review. NWD/NWC tanpa akun Autodesk. |
| **3D Review** (ala Navisworks) | Federated model (plot plan + beberapa model kontraktor). Model besar digambar per material (BatchedMesh) — 16 ribu objek = ±16 draw call, ringan di HP. Pilih per **Bagian / Komponen / Item** (pipa+tutup, branch, equipment), model tree bertingkat (layer → item → komponen) + cari tag/nomor line, properti dengan **koordinat site asli** (E/N/Elev, origin converter dikembalikan), sumber file, volume solid. **Section box**, **X-ray**, hide/isolate, viewpoints + komentar, offset/rotasi/unit per layer. |
| **Measure** | Snap ke sudut ■ / tepi ▲ / permukaan ●, garis preview, jarak + H / V + ΔE / ΔN, mode **Titik** (koordinat E/N/Elev), mode **Terdekat** (jarak bersih antar dua objek), m / mm, hapus per ukuran, ekspor CSV. |
| **Clash detective** | Hard (dengan toleransi mm: kontak/sentuhan diabaikan, tembus dilaporkan), containment, clearance. Bisa cek di dalam satu model; abaikan dalam satu item (branch/equipment); satu hasil per pasangan komponen. Status workflow, zoom ke clash, export **XLSX**. |
| **MTO** | Per komponen: volume (m³) hanya untuk solid tertutup, luas (m²), berat per material. Equipment & pipa E3D (envelope pejal) = Other, baja = struktur, beton = pondasi/slab/bund. Override per komponen di Properti. Export **XLSX**. |
| **4D Progress** | Import **Daily Activity Report PDF** kontraktor (satu file per hari) langsung di app: tabel BQ dibaca otomatis (aktivitas, unit, volume, % progress) lalu digabung per **paket kerja** (Surge Tank, MCC Room, Main Header Segment 1-4, CTI-05, …). Petakan objek 3D ke paket kerja (pilih objek → ◎, atau cari nama), lalu **scrub / play** timeline: tiap paket berubah abu → kuning → hijau mengikuti progress harian, plus S-curve, manpower, concern kontraktor, **record ke video**, dan export **XLSX** (juga bisa import ulang sebagai CSV). |

### Format file

- **Langsung di app:** GLB, glTF (+bin/texture), FBX, OBJ (+MTL), DAE, STL, PLY.
- **Lewat converter (GitHub Actions):** **NWD, NWC** (tanpa Autodesk), **DWFx, DWF, SKP**, RVT, IFC, DWG 3D (via Autodesk APS).
  Format ini closed/proprietary — tidak bisa dibaca langsung di browser, jadi dikonversi ke GLB terkompresi dulu.
- Alternatif cepat: minta kontraktor export **FBX** (Navisworks: *Output → Export Scene → FBX*), SketchUp: *File → Export → 3D Model → glTF/DAE/FBX*.


### 4D v2 (0.9)
- **Build sequence:** the model builds itself in construction order (civil → supports → equipment → piping → electrical); layers named *existing* stay put. Packages mapped to objects reveal by their own %, pipes along their route.
- **Auto-map pipes:** pipe nodes (`MGNO-…`) are split into the header segments along the route; support nodes → pipe-support piling. *Flip segment order* if segment 1 is at the other end.
- **Plan vs actual:** import a baseline CSV (`package, start, finish`); the S-curve shows the plan (dashed) and ahead/behind.
- **Weights:** per-package weight for the overall % (default = number of activities).
- **Video with panels:** *Play & record* burns the title (project, date, progress vs plan), active operations and build sequence into the video.
- **Demo data:** *Load demo: Seruni WF (simulated)* loads simulated daily reports + baseline and auto-maps them (data/seruni, not a contractor report).
- **Weekly and monthly reports:** choose *Weekly* or *Monthly* and the panel builds a printable A4 report for the week ending at the slider date — KPIs (actual, plan, deviation, SPI, manpower), forecast finish, S-curve with manpower, 3D pictures of what is built, package table, work progressed this week with quantities, 2-week look-ahead and issues. Print → Save as PDF.
- Package rows show the planned % (amber tick), deviation and a sparkline; open a package for its own S-curve. The panel has a stats band (actual, planned, deviation with SPI, manpower), an S-curve with a crosshair readout (tap or drag to jump), issue marks above the timeline and a daily progress calendar (tap a day to jump). The monthly report adds the calendar and a week-by-week table. *CSV templates* downloads blank daily-report and baseline files. The 4D panel, overlays and reports follow the ID/EN switch.
- **Baseline from the schedule:** *Import baseline* reads Primavera P6 (.xer) and Microsoft Project (.xml) as well as the simple CSV. Activities are matched to the daily report by name (WBS names help), so each activity follows its own planned dates and the plan curve and SPI are activity-level. Sample files: `public/samples/seruni/Seruni_WF_baseline_SIMULASI.xer` / `.xml`.
- **Contract-value weighting:** when the daily report carries a `rate` (unit price) or `amount` column, progress can be weighted by contract value (BQ quantity × unit rate) instead of the number of activities. Switch in the panel; the reports state which weighting was used.
- **4D data on GitHub:** *Save to GitHub* stores the reports, baseline, weights and mapping as `data/4d/<project>.4d.json.gz` in the converter repository; *Load from GitHub* brings them to another device (object mapping is redone by name when the model differs). A public repository is confirmed before the first save.
- **Smoother playback on phones:** resolution steps down while the model animates and returns to full sharpness when it stops (never while recording).
- **CI:** every push runs the unit tests, a build and a browser smoke test (Seruni demo, weekly and monthly report) in `.github/workflows/ci.yml` (`scripts/smoke.mjs`).
- Offplot/Onplot groups collapse; packages or whole groups can be removed from 4D and restored.

## Jalankan lokal

```bash
npm install
npm run dev        # buka http://localhost:5173 (atau IP laptop dari HP di Wi-Fi yang sama)
npm test           # unit test: PDF vector, clash, MTO, XLSX
npm run build      # output ke dist/
npm run build:single  # + dist/review3d.html (1 file, offline)
```

## Deploy ke GitHub Pages

1. Buat repo baru di GitHub (mis. `3D-review`), push isi folder ini ke branch `main`.
2. Repo → **Settings → Pages → Source: GitHub Actions**.
3. Workflow `Deploy to GitHub Pages` jalan otomatis tiap push. URL: `https://<username>.github.io/3D-review/`.

### Install di device

- **iPhone / iPad:** buka URL di Safari → Share → **Add to Home Screen**.
- **Android:** Chrome → menu → **Install app**.
- **Laptop:** ikon install di address bar Chrome/Edge.

Data (project, PDF, model) tersimpan **di device masing-masing** (IndexedDB, offline). Pindah device → **Backup** di halaman project, lalu **Restore backup** di device lain.

## Model kontraktor NWD / DWFx / SKP

Tombol **3D Review → Models → Convert NWD · DWFx · SKP** mengirim file ke repo GitHub milikmu (boleh repo yang sama dengan app ini), dikonversi di server GitHub, lalu GLB-nya otomatis masuk ke 3D Review.

| Format | Mesin konversi | Butuh akun Autodesk? |
|---|---|---|
| **.nwd, .nwc** | [nwd-reader](https://github.com/1817716374/nwd-reader) + `tools/nwd2glb` (C++, jalan di runner GitHub). Mesh + primitif silinder/lingkaran E3D/PDMS (pipa, kolom, tangki) | **Tidak** |
| .dwfx, .dwf, .skp, .rvt, .ifc, .nwf | Autodesk APS Model Derivative + svf-utils | Ya (2 secret) |

**Setup sekali** (panduan juga ada di dialog ⚙ di panel Models):

1. Pakai repo app ini (mis. `Malegiw/3D-review`) atau repo lain. Di repo **publik**, file NWD dan GLB bisa diunduh siapa pun — centang *Encrypt uploads* di dialog kalau perlu (token butuh *Secrets: Read & write*).
2. Buat **fine-grained token** (<https://github.com/settings/personal-access-tokens/new>) hanya untuk repo itu: *Contents: Read & write*, *Actions: Read*, *Workflows: Read & write*.
3. Di app: isi repo + token → **Install converter** → **Save**. Selesai untuk NWD/NWC.
4. *(Opsional, untuk DWFx/SKP/RVT/IFC)* <https://aps.autodesk.com/hubs> → Create application → **Traditional Web App** → callback = alamat app → API access *Data Management* + *Model Derivative* → simpan `APS_CLIENT_ID` dan `APS_CLIENT_SECRET` di repo → *Settings → Secrets and variables → Actions*.

Pemakaian: pilih file (≤ 75 MB) → upload ke `models/incoming/` → GitHub Actions mengonversi (build reader pertama kali ±3–5 menit, berikutnya ter-cache) → GLB di `converted/glb/` → app mengunduh dan menambahkannya otomatis. Konversi tetap jalan walau app ditutup.

Hasil uji: file FEED piping 9,6 MB → 14.349 objek, 1,66 juta segitiga, 244 × 28 × 170 m, GLB terkompresi 16 MB, waktu baca < 1 detik.

**Lisensi nwd-reader:** PolyForm Noncommercial 1.0.0 — gratis untuk penggunaan pribadi/non-komersial; penggunaan komersial (termasuk untuk pekerjaan perusahaan) memerlukan lisensi dari pembuatnya. Workflow mengunduh nwd-reader saat dijalankan; kodenya tidak disertakan di repo ini.

Alternatif tanpa converter: Navisworks Manage/Simulate → *Output → Export Scene → FBX* → import FBX langsung.

Lokal: `NWD2GLB=/path/nwd2glb node tools/nwd-convert.mjs file.nwd --out converted` (build nwd-reader + `tools/nwd2glb` dengan CMake), atau `cd tools && APS_CLIENT_ID=… APS_CLIENT_SECRET=… node aps-convert.mjs file.dwfx --out ../converted`.

## Versi 1 file (offline)

`npm run build:single` → `dist/review3d.html`: satu file HTML (CSS, font, app, pdf.js worker, sample) yang bisa dibuka langsung di laptop dengan double-click, tanpa server.

## Struktur

```
src/
  main.js            shell, routing (#home, #p-<id>-<tab>), boot
  core/              db (IndexedDB), domain (status, kategori, material), xlsx writer, backup, UI helpers,
                     theme (Terang/Gelap/Sistem), i18n + i18n-id (kamus Bahasa Indonesia)
  engine/            viewer (Three.js), pdf + pdfvector (ekstraksi vektor), plotbuild (2D→3D),
                     motion (build-up, orbit, tour), clash (three-mesh-bvh), mto, loaders
  views/             home, project (overview + docs), plotplan editor, review (3D tools), figure (plot plan isometrik)
  styles/app.css     satu stylesheet: font Geist + Geist Mono (subset Latin), token terang/gelap, semua komponen
tools/               aps-convert.mjs (APS → SVF → glTF → GLB meshopt), make-sample.mjs
public/              manifest, service worker, icon, pdf.js fonts/wasm, sample PDF & GLB
.github/workflows/   deploy.yml (Pages), convert-models.yml (APS)
```

## Catatan teknis

- Satuan internal meter, Y ke atas, **north = −Z**. Properties menampilkan E / N / Elev.
- Model ber-koordinat besar (UTM): pakai tombol **Centre on origin** di layer, lalu atur offset agar overlay dengan plot plan.
- Hard clash ikut menghitung permukaan yang bersentuhan (seperti Navisworks hard tanpa tolerance). Gunakan *Ignore clashes inside the same layer* untuk kurangi noise.
- Volume MTO akurat untuk solid tertutup. Objek plot plan selain foundation/paving/bund adalah *envelope* (ruang), jadi masuk kategori *Other*.
- iOS membatasi ukuran canvas (~16,7 MP) — render PDF dibatasi 3000 px di HP, 4096 px di laptop.

## Roadmap

1. IFC native di browser (web-ifc) + properti BIM dari SVF (property DB).
2. Sync multi-user (Supabase/Firebase) — komentar & status clash bareng kontraktor.
3. 4D TimeLiner: link deliverable/schedule ke objek 3D, animasi progres konstruksi.
4. Redline markup di viewpoint, export PDF clash report dengan screenshot.
5. Auto-recognition plot plan (AI) dari PDF scan + layer CAD.
6. Compare revisi model kontraktor (added / removed / moved).
7. AR di lapangan (USDZ Quick Look iPad/iPhone, WebXR Android).
8. Build native App Store / Play Store via Capacitor.

---
© 2026 Yan Malegi Diardi. All rights reserved. · Review 3D

Referensi desain: pola interaksi dari Arc, beUI dan Bencho (diport ke CSS/JS biasa, tanpa kode mereka); audit dengan unslop oleh Damir Sokolovsky (@heydamir, CC BY 4.0) dan linter Hallmark. Gambar plot plan (`src/views/figure.js`) mengikuti aturan Hairline oleh Lucas Marques (MIT License, Copyright (c) 2026 Lucas Marques).


## 4D Progress (laporan harian)

1. **3D Review → 4D progress → Import daily report PDF / CSV.** Pilih semua PDF laporan harian sekaligus (nama file bebas; tanggal dibaca dari isi laporan). Laporan tanggal yang sama diganti, jadi tiap hari tinggal tambah PDF baru.
2. Aktivitas dikelompokkan per judul di tabel laporan (paket kerja). Baris yang ditulis ulang kontraktor dari hari ke hari (mis. "Install Pipe Line 12"" → "Install Pipe Line 12" Onplot Meno GS") disambung otomatis bila ≥ 55 % kata sama; baris yang baru muncul dihitung 0 % sebelum hari pertamanya.
3. **Mapping:** pilih objek di 3D (Select resolution: Item / Component) → tombol ◎ pada paket kerja, atau 🔍 untuk mencari nama objek / layer. Satu objek hanya bisa masuk satu paket. Objek di dalam blok model besar (merged) digambar sebagai overlay berwarna di atas blok; model lain diwarnai langsung.
4. **Timeline:** slider / play (1-8 hari per detik), *Dim the rest of the model* (X-ray untuk yang belum dipetakan), *Hide not-started packages* (objek belum mulai disembunyikan), *Play & record* menyimpan video MP4/WebM.
5. **Overall %** = rata-rata biasa dari % tiap aktivitas (tanpa bobot biaya / manhour; baris "summary" tidak ikut). Untuk S-curve berbobot, tambahkan kolom bobot di export XLSX atau minta baseline schedule (P6) — rencana berikutnya: kurva *planned vs actual*.

Format CSV (long): `date;package;activity;unit;bq;progress` (+ `package_id`, `area` opsional), sheet **Long** di export XLSX bisa disimpan sebagai CSV dan di-import kembali. Semua data tersimpan di perangkat (IndexedDB) dan ikut **Backup / Restore**.
