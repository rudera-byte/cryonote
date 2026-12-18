# CryoNote — Winter Hacks Submission & Post-Event Checklist

> **Submission Window:** Opens **Sunday, Dec 20, 2026 at 8:00 AM IST** · Deadline listed as **Sunday, Dec 20, 2026 at 12:00 AM (Midnight) IST** (`deadlines.md` / `requirements.md`) — submit early on Dec 20 to avoid any midnight cutoff ambiguity.  
> **Rule:** Submit **once per team**; team membership locks immediately upon submission.

---

## 1. Eligibility & AWS Builder Center Profile

- [ ] **WeMakeDevs Account & Check-In:** Confirm every team member registered individually for the Bharat Builds Tour and checked in to **Winter Hacks**.
- [ ] **SheerID University Verification:** Verify current student enrollment on **AWS Builder Center** via SheerID (free, ~2 minutes, no credit card).
  - If verification fails, retry with a clear student ID, fee receipt, or enrollment letter with current dates; if still blocked, contact [SheerID Student Help Center](https://support.sheerid.com/en-US/help-center/student) and email `contact@wemakedevs.org`.
- [ ] **AWS Builder Center Profile Pic & Bio:** Upload a profile picture and fill out your bio on AWS Builder Center (required for badges).
- [ ] **WeMakeDevs Space Intro:** Join the WeMakeDevs space on AWS Builder Center (`https://bit.ly/wmd-space`) and post an introduction.

---

## 2. Public GitHub Repository

- [ ] **Push to Public GitHub Repo:** Ensure `cryonote` is pushed to a **publicly accessible** GitHub repository (`git remote -v` currently has no remote configured locally).
- [ ] **Verify Commit Dates (Dec 17–20, 2026):** Confirm all commits on the public repository fall strictly within **Dec 17–20, 2026** (history outside event dates causes automatic team disqualification).
  ```bash
  git -C /home/blue/Documents/src/WeMakeDevs/WinterHacks/cryonote log --format="%h %ad %s"
  ```
- [ ] **Final Local Test & Build Check:**
  ```bash
  cd /home/blue/Documents/src/WeMakeDevs/WinterHacks/cryonote
  make test
  ```
- [ ] **Attribution & Docs:** Verify `README.md`, `SUBMISSION_WRITEUP.md`, and third-party package licenses are clean and accurate.

---

## 3. Demo Video (`≤ 3:00` on YouTube)

- [ ] **Record Following `DEMO_SCRIPT.md` (~2:40 runtime):**
  - [ ] Live HTTPS app at `https://awzyl9rgyk.execute-api.ap-southeast-2.amazonaws.com/`
  - [ ] Real-time crystal growth + syllable callout ticks
  - [ ] **Polar Laser & Crystal Chime** sweep around the **Polar Energy Oscilloscope**
  - [ ] **Dual-Voice Interference** crystal from the **Live DynamoDB Gallery**
  - [ ] **AWS Sky Match** (`CryoNoteSkyMatch` Step Functions `Map`, 8 parallel `CryoNoteSolverWorker` C++ Lambdas, `CryoNoteNarrator` Cloud Biography, **AWS Execution Provenance** card, DynamoDB `CryoNoteCrystals` & S3 persistence)
  - [ ] **2D / 3D Ornament Relief** toggle + watertight **`.STL`** / laser **`.SVG`** export / **Publish Share Link**
  - [ ] Terminal showing `make test` and `make local`
- [ ] **Strict Length & Visibility:** Confirm YouTube video is **≤ 3:00** and set to **Public** or **Unlisted** (never Private).
- [ ] **Signed-Out Verification:** Open the YouTube URL in a **signed-out / incognito browser** to confirm it plays without login.

---

## 4. Submission Form (`SUBMISSION_WRITEUP.md`)

- [ ] **Paste Writeup:** Use `/home/blue/Documents/src/WeMakeDevs/WinterHacks/cryonote/SUBMISSION_WRITEUP.md` (covers Problem, Build/Implementation, AWS Architecture, and Judging Criteria).
- [ ] **Verify YouTube Link Inserted:** Replace `<INSERT_PUBLIC_OR_UNLISTED_YOUTUBE_URL>` before submitting.
- [ ] **Verify AI Coding Tools Disclosure:** Confirm **Antigravity (Google DeepMind)** is explicitly listed in the submission writeup.
- [ ] **Verify Live & Repo Links:** Test both the GitHub repo URL and `https://awzyl9rgyk.execute-api.ap-southeast-2.amazonaws.com/` in a fresh incognito window.

---

## 5. Sunday Post-Submission AWS & Local CLI Cleanup

> [!WARNING]
> **Run AWS teardown BEFORE deleting `~/.aws` and `~/.local/bin/aws`**, and only tear down the AWS stack once you are ready to take `https://awzyl9rgyk.execute-api.ap-southeast-2.amazonaws.com/` offline (if judging checks live URLs after Sunday midnight, wait until judging completes).

1. **Empty S3 buckets created for the stack (if non-empty, CloudFormation cannot delete a non-empty S3 bucket):**
   ```bash
   # Look up the CryoNoteBucket name from stack outputs, then empty it:
   aws cloudformation describe-stacks --stack-name <YOUR_STACK_NAME> --region ap-southeast-2 \
     --query "Stacks[0].Outputs[?OutputKey=='BucketName'].OutputValue" --output text
   aws s3 rm s3://<CRYONOTE_BUCKET_NAME> --recursive --region ap-southeast-2
   ```
   *(If you also want to remove the deployment artifact bucket used for `CodeBucket`, empty/delete that bucket too.)*

2. **Delete the CloudFormation stack (removes API Gateway, Lambdas, IAM roles, Step Functions `CryoNoteSkyMatch`, DynamoDB `CryoNoteCrystals`, and `CryoNoteBucket`):**
   ```bash
   aws cloudformation delete-stack --stack-name <YOUR_STACK_NAME> --region ap-southeast-2
   aws cloudformation wait stack-delete-complete --stack-name <YOUR_STACK_NAME> --region ap-southeast-2
   ```

3. **Remove local AWS CLI installation, credentials, and toolkit home:**
   ```bash
   rm -rf ~/.local/share/aws-cli ~/.local/bin/aws ~/.local/bin/aws_completer ~/.aws /home/blue/Documents/src/WeMakeDevs/WinterHacks/.toolkit-home
   ```
