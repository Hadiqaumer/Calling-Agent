# Free Deployment Guide — LeadGuard on Render.com

## Step 1: Create GitHub Repository

1. Go to https://github.com/new
2. Repository name: `leadguard`
3. Make it **Public**
4. Click **Create repository**

## Step 2: Push Code to GitHub

Run these commands in your project folder:

```bash
git init
git add .
git commit -m "LeadGuard production ready"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/leadguard.git
git push -u origin main
```

## Step 3: Deploy on Render.com

1. Go to https://render.com and sign up (free)
2. Click **New +** → **Blueprint**
3. Connect your GitHub account
4. Select your `leadguard` repository
5. Render will read `render.yaml` and auto-configure everything!

### What Render creates automatically:
- **Web Service** — Node.js server (free tier)
- **PostgreSQL Database** — `leadguard-db` (free tier, 90 days)
- **Auto-deploy** — every `git push` updates the live site

## Step 4: Get Your Live URL

After deployment (takes ~5 minutes), you'll get a URL like:

```
https://leadguard-abc123.onrender.com
```

This is your **LIVE website**! Share it with anyone.

## Step 5: First Login

Use any demo account:
- `sohail@leadguard.com` / `admin123` (Super Admin)
- `manager@leadguard.com` / `manager123` (Manager)

## Important Notes

| Limitation | Solution |
|-----------|----------|
| Free web service **sleeps after 15 min** | First visit takes ~30 sec to wake up |
| Free PostgreSQL **expires after 90 days** | Before expiry, backup data and create new DB |
| File uploads not persisted | Use cloud storage for production files |

## Alternative: Railway.app

1. Go to https://railway.app
2. New Project → Deploy from GitHub repo
3. Add PostgreSQL plugin
4. Set environment variables
5. Deploy!

## Need Help?

If deployment fails, check:
1. `render.yaml` is in project root
2. `package.json` has `"start": "node server/server.js"`
3. GitHub repo is public
4. Environment variables are set correctly in Render dashboard
