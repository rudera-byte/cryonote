# CryoNote — Winter Hacks Submission Checklist

Deadline: **Sunday, Dec 20, 2026 (strictly before midnight IST; portal opens Sunday 8:00 AM IST).**

## Pre-Submission Checklist
- [ ] **WeMakeDevs Registration:** Registered and checked in to Winter Hacks with your own WeMakeDevs account.
- [ ] **AWS Builder Center + SheerID:** University enrollment verified via SheerID, profile picture + bio added, introduced in WeMakeDevs space (`https://bit.ly/wmd-space`).
- [ ] **Public GitHub Repo:** Push `cryonote/` to a public GitHub repo (verify all commits are dated **Dec 17–20, 2026**; do NOT commit `.aws/` or `.toolkit-home/`).
- [ ] **MIT License & Credits:** `cryonote/LICENSE` present; Gravner–Griffeath (2008), Open-Meteo, Amazon Polly, and Antigravity (Google DeepMind) credited in `README.md` & `SUBMISSION_WRITEUP.md`.
- [ ] **YouTube Demo Video (`≤ 3:00`):** Record real live browser walkthrough following `DEMO_SCRIPT.md` (with Optical Ice Record playback, DevTools Network `crystal.png`-only proof, offline PNG drop, live AWS Sky Match + terminal proof, 3D Orbit + STL/SVG). Upload as **Public or Unlisted** with `.srt` captions and verify it opens in a **signed-out browser**.
- [ ] **Writeup:** Paste `SUBMISSION_WRITEUP.md` (with live GitHub URL + YouTube URL filled in) into the Winter Hacks submission form.
- [ ] **Incognito Smoke Test:** Verify the GitHub URL, YouTube URL, and live app (`https://awzyl9rgyk.execute-api.ap-southeast-2.amazonaws.com/`) all load cleanly in a signed-out browser.

## Keep AWS Stack Live During Judging!
Do **not** delete the `cryonote` CloudFormation stack until after Winter Hacks judging finishes. Once judging is complete, clean up with:
```bash
AWS=/home/blue/.local/bin/aws
$AWS s3 rm s3://cryonote-cryonotebucket-ah7jjyut56d8 --recursive --region ap-southeast-2 --profile winterhacks
$AWS s3 rm s3://cryonote-staging-244130779015-aps2 --recursive --region ap-southeast-2 --profile winterhacks
$AWS cloudformation delete-stack --stack-name cryonote --region ap-southeast-2 --profile winterhacks
$AWS s3api delete-bucket --bucket cryonote-staging-244130779015-aps2 --region ap-southeast-2 --profile winterhacks
rm -rf ~/.local/share/aws-cli ~/.local/bin/aws ~/.local/bin/aws_completer ~/.aws /home/blue/Documents/src/WeMakeDevs/WinterHacks/.toolkit-home
```
