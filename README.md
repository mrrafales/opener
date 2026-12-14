# Class Opener

A daily class opener. Students open a link, pick their student code, answer one question, and their response is saved to a Google Sheet. The teacher sees results behind a PIN and can export a CSV.

- **Front end:** static HTML/CSS/JS on GitHub Pages (this repository, public).
- **Back end:** a Google Apps Script web app attached to a Google Sheet.
- **No secrets in this repo.** The PIN lives in Apps Script's Script Properties. Student data lives only in the Sheet.

## Files

| Path | Purpose |
|---|---|
| `index.html`, `js/student.js` | Student page |
| `teacher.html`, `js/teacher.js` | Teacher page (PIN) |
| `css/style.css` | Shared styles |
| `js/config.js` | The Apps Script web app URL (not a secret) |
| `js/storage.js` | The **only** code that talks to the back end: `getTodayQuestion`, `saveResponse`, `getResponses`, `exportCsv`. Swap this file to move to a real database later. |
| `apps-script/Code.gs` | Back end. Paste into the Apps Script editor. |
| `apps-script/appsscript.json` | Reference settings (time zone, web app access). |

---

## Part 1: Create the Sheet and Apps Script

1. Sign in to your **district** Google account. Create a new Google Sheet named `Class Opener Data`.
2. In the Sheet, open **Extensions → Apps Script**.
3. Delete the starter code in `Code.gs`, then paste in the full contents of `apps-script/Code.gs` from this repo. Click **Save** (disk icon).
4. Click **Project Settings** (gear icon, left side):
   - Set **Time zone** to `(GMT-05:00) Eastern Time - New York`.
   - Scroll to **Script Properties**, then choose **Add script property**:
     - Property: `TEACHER_PIN`
     - Value: your PIN. Use at least 6 digits, and don't reuse a password.
   - Click **Save script properties**.
5. Go back to **Editor** (`< >` icon). In the function dropdown at the top, choose `setup`, then click **Run**.
   - Google will ask you to authorize the script. Choose your account and click **Allow**. If you see "Google hasn't verified this app", click **Advanced → Go to (project name)**. This is your own script.
6. Go back to the Sheet. You should now see four tabs:
   - **Questions**: a question bank with 3 samples.
   - **Schedule**: today's date is set to `q001`.
   - **Roster**: student codes A1–A8 and B1–B7. Codes only, never names.
   - **Responses**: starts empty.

## Part 2: Deploy the web app

1. In the Apps Script editor, click **Deploy → New deployment**.
2. Click the gear next to "Select type" and choose **Web app**.
3. Set these options:
   - Description: `Class Opener v1`
   - Execute as: **Me**
   - Who has access: **Anyone**
4. Click **Deploy**, then copy the **Web app URL** (it ends in `/exec`).
5. Test the URL by pasting it into a browser tab. You should see `{"ok":true,"message":"Class Opener API is running."}`.

> **If "Anyone" is not an option:** your district may block public web apps. The student page needs this setting, because it calls the script from github.io. Ask district IT to allow Apps Script web apps with "Anyone" access for your account. Choosing "Anyone within West Clermont" will **not** work with this design.

### Updating the script later
Edit `Code.gs`, save, then go to **Deploy → Manage deployments**. Click the pencil icon, set **Version: New version**, and click **Deploy**. **The URL stays the same.**
(Choosing "New deployment" again creates a *different* URL, so avoid it.)

## Part 3: Connect the front end and publish on GitHub Pages

1. Open `js/config.js` and replace `PASTE_YOUR_WEB_APP_URL_HERE` with your web app URL. Keep the quotes.
2. On github.com, create a new **public** repository named `opener`. Don't add a README, because you already have one.
3. Upload the files using one of these options:
   - **Easiest:** on the empty repo page, click **uploading an existing file**. Drag in everything inside the `opener` folder (`index.html`, `teacher.html`, `README.md`, and the `css`, `js`, `apps-script` folders), then click **Commit changes**.
   - **Or with git:** run these commands from the `opener` folder:
     ```
     git add .
     git commit -m "Class Opener v1"
     git branch -M main
     git remote add origin https://github.com/YOUR-USERNAME/opener.git
     git push -u origin main
     ```
4. In the repo, go to **Settings → Pages**. Under **Build and deployment**, set Source to **Deploy from a branch**, Branch to **main**, and folder to **/ (root)**. Click **Save**.
5. Wait 1–2 minutes. Your links will be:
   - Students: `https://YOUR-USERNAME.github.io/opener/`
   - Teacher: `https://YOUR-USERNAME.github.io/opener/teacher.html`

## Part 4: Test before using it with students

1. Open the student link, choose Workshop A, choose **A1**, answer the sample question, and submit.
2. Open the teacher link and enter your PIN. You should see A1's answer and the count.
3. Submit again as A1 with a different answer. The teacher view should show **one** row for A1 with the new answer.
4. Enter a wrong PIN 5 times. You should be locked out for 10 minutes. (The lockout applies to everyone, including you.)
5. Download a CSV and open it.
6. Delete the test rows from the **Responses** tab.

---

## Daily use

**Add questions** to the **Questions** tab, one per row:

| Column | What to enter |
|---|---|
| `id` | Any unique short code, e.g. `q004`, `math-fractions-1`. Don't change an ID once it has responses. |
| `type` | `mc`, `text`, or `number` |
| `prompt` | The question students see |
| `choices` | Multiple choice only: separate choices with `\|`, e.g. `Yes \| No \| Not sure` |
| `active` | `TRUE`, or leave blank. Set it to `FALSE` to retire a question. |

**Schedule a question** by adding a row to the **Schedule** tab: the `date` and the `questionId`. You can schedule ahead or the same morning. If a date has two rows, the lower row wins.

**Change the roster** in the **Roster** tab. Use codes only, never real names.

**Responses:** the app writes these. You can read them, but avoid editing the tab while a class is answering.

## How it stays safe

- The PIN is checked by the Apps Script on every teacher request, never in the browser. Five wrong tries locks out all PIN entry for 10 minutes.
- Every submission is checked on the server:
  - The code must be on the Roster.
  - The question must be today's question.
  - The answer must be a listed choice (multiple choice), a real number (number), or 200 characters or less (text).
- The date always comes from the server (Eastern time), not the student's computer.
- One answer per student code per day. Submitting again replaces the earlier answer.
- Answers are stored as plain text, so a student can't plant a formula in the Sheet. The CSV export also neutralizes formula-like cells.
- **Known limitation:** anyone with the link can choose any student code. The teacher view shows submission times so you can spot anything odd. Fixing this properly requires student logins (a future version).

## Troubleshooting

| Problem | Fix |
|---|---|
| "The app is not connected yet" | Set `API_URL` in `js/config.js` and push again. |
| "Could not reach the server" | Check that the deployment's access is **Anyone** and that the URL ends in `/exec`. |
| "No opener today" | Add today's date to the **Schedule** tab and check that the question ID matches a Questions row. Multiple-choice questions need at least 2 choices. |
| "Today's question has changed" | You changed the schedule mid-class. Students should reload the page. |
| Changes to `Code.gs` aren't working | Deploy a **New version** (see "Updating the script later"). |

## Later: MrRafales.com/opener

When you're ready to use the custom domain, at GoDaddy change **only the website records** (`A` records for `@`, and `CNAME` for `www`). **Do not touch the MX or other email records.** Detailed steps will come when we do this.
