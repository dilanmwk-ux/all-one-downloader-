# Build APK/AAB with GitHub Actions

1. Create an empty GitHub repository (do not initialize it with README, license, or .gitignore).
2. Upload this project to the repository from Termux using the commands below.
3. GitHub Actions starts automatically on every push to `main`. You can also run it manually from the Actions tab.
4. Open the workflow run, scroll to **Artifacts**, and download `all-in-one-downloader-android`.

The artifact contains a debug APK (for installing/testing) and an unsigned release AAB. The AAB must be signed before publishing to Google Play.

## Termux commands

```sh
pkg update -y && pkg install git unzip nodejs-lts -y
termux-setup-storage
cd ~/storage/downloads
unzip -o All-In-One-Downloader-Capacitor-onyxdl.zip
cd all-one-downloader--main
git init
git branch -M main
git add .
git commit -m "Prepare Android Capacitor project"
git remote add origin https://github.com/USERNAME/REPOSITORY.git
git push -u origin main
```

Replace `USERNAME/REPOSITORY` with your GitHub username and repository name. GitHub does not accept account passwords for HTTPS Git pushes; use a Personal Access Token when Git asks for a password, or configure SSH.
