# IKLens deploy checklist
1. Back up the database (Firebase console > Realtime Database > Export). Keep the export out of Git.
2. Netlify: base directory `site`, publish directory `site`. Variables: CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET. Deploy through Git or the Netlify CLI so functions are built.
3. Publish `firebase/database.rules.json` straight after the site.
4. Redeploy `site/functions` on Render.
5. Cloudinary: disable unsigned preset o13hipx3; set usage alerts.
6. Replace [DATE] in site/pages/{privacy,terms,cookies,refunds}.html.
7. Test: signup, login, upload, submit, favorite, share links, popups, announcement, profile save, notifications, admin login, contact form.

## Still open
Feedback and collection spam limits, enforcing the CSP, in-app account deletion, full-catalog pagination and image resizing.
