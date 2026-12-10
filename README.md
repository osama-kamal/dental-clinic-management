# Dental Clinic Management

> برنامج سطح مكتب لإدارة عيادة أسنان، بيشتغل من غير إنترنت، وكل بيانات العيادة محفوظة على جهازك.
>
> [القسم العربي تحت](#بالعربية)

An offline desktop app for running a dental clinic: patients, appointments, an interactive odontogram, treatment plans, billing, inventory and reports. Arabic-first interface (RTL), data in a local SQLite file.

![Dashboard](docs/screenshots/ar-dashboard.png)

## What it does

One program for the clinic's daily work: patient records with medical history and allergy warnings, appointments on a day, week and month calendar, an interactive tooth chart, treatment plans with cost estimates, invoices and payments, stock, and reports. The interface is Arabic and right-to-left throughout, and the data stays on the clinic's computer, so the app works with no network connection.

## Screenshots

| Sign in | Dashboard |
| --- | --- |
| ![Sign in](docs/screenshots/ar-signin.png) | ![Dashboard](docs/screenshots/ar-dashboard.png) |

| Patient file | Dental chart |
| --- | --- |
| ![Patient file](docs/screenshots/ar-patient-file.png) | ![Dental chart](docs/screenshots/ar-dental-chart.png) |

| Dental chart as a Receptionist (read-only) |
| --- |
| ![Read-only chart](docs/screenshots/ar-chart-readonly.png) |

## Roles and permissions

| Role | What they can do |
| --- | --- |
| Administrator | Everything: patients, appointments, treatments and the dental chart, billing, inventory, reports |
| Dentist | Full patient records and clinical notes, appointments, and the dental chart with editing and saving. No billing |
| Receptionist | Patients (basic details), appointments, and billing and payments. The dental chart is read-only |

Each role sees only the sections its permissions allow in the sidebar, and the permissions are checked again in the service layer, not just in the UI.

## Features

- **Patient records:** personal details, medical history, allergies and current medications, emergency contact, clinical notes, and image and PDF attachments. A visits tab keeps the clinical history: every session with its dentist, time, chief complaint and the notes written when it closed.
- **Appointments and the day sheet:** day, week and month calendar, conflict detection, colour-coded statuses, and reminders for upcoming appointments. A "today" queue sits above the calendar with the one step each patient is due: check in on arrival, seat them (which opens the visit), close the visit when the dentist finishes, or mark a no-show. Every step is saved to the appointment, so the calendar and the dashboard counts follow.
- **Dental chart (odontogram):** 32 teeth in FDI numbering, per-tooth condition (healthy, crown, filling, missing, implant) and affected surfaces, a docked tooth editor, explicit save with a revision number so one dentist cannot overwrite another's edit, and a read-only view for reception.
- **Treatment plans:** treatment templates with prices, cost estimates, and status tracking per treatment.
- **Billing:** invoices from completed treatments, payments (cash, card, cheque, insurance), discounts that need authorization above a threshold, and PDF export.
- **Inventory:** stock levels, low-stock warnings, movement history, and stock adjustments.
- **Reports:** dashboard KPIs, daily appointments, revenue, patient visit history, and inventory reports, with PDF and CSV export.
- **Arabic and RTL:** the whole interface is right-to-left with system Arabic fonts and no web fonts, because the app runs offline.
- **Accounts and sessions:** bcrypt password hashing, and a session that expires after 30 minutes idle.
- **Backups:** an automatic daily backup at 02:00, the last 30 kept, plus a database integrity check.

## Tech stack

| Layer | Technology |
| --- | --- |
| Language | TypeScript |
| Desktop shell | Electron 28 |
| UI | React 18, Material UI, MUI date pickers |
| Database | SQLite through sql.js (WebAssembly) |
| PDF | pdfkit |
| Auth | bcrypt |
| Build | Vite, electron-builder |
| Tests | Jest, Testing Library, fast-check |

The renderer never touches the database: it calls the main process over IPC, and the services hold the business rules (appointment conflicts, discount authorization, stock rules, chart revisions). Data lives in one local SQLite file, written after each change.

```
src/
  main/        Electron main process: IPC handlers, services, auth middleware
  renderer/    React UI, one folder per module
  database/    schema, migrations, backups
  shared/      types shared by both sides
  web/         browser build of the same app
```

## Install and run

Requirements: Node.js LTS and npm.

```bash
git clone https://github.com/osama-kamal/dental-clinic-management.git
cd dental-clinic-management
npm install
npm run build
npm start
```

For development with hot reload:

```bash
npm run dev
```

Other commands:

```bash
npm test              # Jest + property-based tests
npm run lint
npm run package:win   # or package:mac / package:linux, output in release/
```

On first run the app creates a default Administrator account if no users exist: username `admin`, password `admin123`. Change that password after the first sign-in.

One honest note: there is no user-management screen yet, so adding a dentist or receptionist account is done through `auth:createUser` in the IPC layer.

## Data and backups

The database lives in Electron's user-data folder (`database/clinic.db`), with backups in `backups/` beside it. The app needs no internet connection, no API keys and no `.env` file.

## License

MIT, see `LICENSE.txt`.

---

## بالعربية

برنامج واحد بيمل شغل العيادة اليومي كله: ملفات المرضى وتاريخهم الطبي والحساسية، المواعيد في تقويم يومي وأسبوعي وشهري، مخطط الأسنان التفاعلي، خطط العلاج وتكاليفها، الفواتير والمدفوعات، المخزون، والتقارير. الواجهة عربية بالكامل ومن اليمين للشمال، والبيانات محفوظة في قاعدة SQLite على جهاز العيادة، فالبرنامج بيشتغل من غير إنترنت.

### الأدوار

| الدور | بيقدر يعمل إيه |
| --- | --- |
| مدير النظام | كل حاجة: المرضى والمواعيد والعلاجات ومخطط الأسنان والفواتير والمخزون والتقارير |
| طبيب أسنان | ملفات المرضى كاملة والملاحظات الإكلينيكية والمواعيد ومخطط الأسنان بالتعديل والحفظ، ومن غير فواتير |
| موظف استقبال | المرضى ببياناتهم الأساسية والمواعيد وتسجيل الوصول والغياب والفواتير والمدفوعات، وسجل الزيارات ومخطط الأسنان للعرض فقط، ومن غير بدء أو إنهاء زيارة |

### المميزات

- تسجيل كامل لبيانات المرضى، مع التاريخ المرضي والحساسية والأدوية وجهة اتصال للطوارئ والمرفقات.
- تقويم مواعيد يومي وأسبوعي وشهري، مع كشف التعارض وحالات ملونة وتنبيه للمواعيد القريبة.
- قائمة يوم للاستقبال فوق التقويم: تسجيل وصول المريض، بدء الزيارة لما يقعد على الكرسي، إنهاء الزيارة لما يخلص الدكتور، أو تسجيل إنه مش حضر. كل خطوة بتتحفظ على الموعد، فالتقويم وأرقام لوحة التحكم بيمشوا معاها.
- سجل زيارات في ملف المريض: كل زيارة بتاريخها والطبيب اللي شافها والشكوى وملاحظات الإغلاق.
- مخطط أسنان تفاعلي بترقيم FDI، وحالة لكل سن وأسطح مصابة، وحفظ يدوي بمراجعة، وقراءة فقط للاستقبال.
- خطط علاج بأسعار وتقدير تكلفة، وفواتير ومدفوعات مع تصدير PDF.
- مخزون بأرصدة وتنبيهات حد أدنى وسجل حركة، وتقارير مع تصدير PDF و CSV.
- واجهة عربية من اليمين للشمال بخطوط النظام، من غير خطوط ويب لأن البرنامج شغال أوفلاين.
- نسخة احتياطية يومية تلقائية، والاحتفاظ بآخر 30 نسخة، وفحص لسلامة قاعدة البيانات.

### التشغيل

التقنيات والأوامر التفصيلية في قسمي Tech stack و Install and run فوق. أول تشغيل البرنامج بينشئ حساب مدير النظام الافتراضي باسم `admin` وكلمة مرور `admin123`، وغيّرها بعد أول دخول. مفيش شاشة لإدارة المستخدمين لحد الآن، فإضافة طبيب أو موظف استقبال بتتعمل عن طريق `auth:createUser` في طبقة الـ IPC.
