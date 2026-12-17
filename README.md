# SCI '65 Maker Space website

A small static website for the SCI '65 Maker Space. Plain HTML, one CSS file and one small JS file. No build step.

## Pages

- `index.html` - Home
- `about.html` - About the lab
- `guides.html` - Guides and equipment
- `guide-3d-printing.html` - Full 3D printing guide
- `projects.html` - Project showcase
- `supervisors.html` - PACE Hours supervisors
- `contact.html` - Contact, hours and the equipment suggestion form

Styles are in `css/styles.css`; the collapsible guide steps and photo lightbox are in `js/main.js`.

## Preview locally

Open `index.html` in a browser, or run this in the site folder and visit http://localhost:8000:

    python3 -m http.server

## Add a photo

Put the file in `images/`, then add an `<img>` inside the matching `<figure class="ph">`:

    <figure class="ph ph--4x3">
      <span>Project photo</span>
      <img src="images/your-photo.jpg" alt="Describe the photo">
    </figure>

The photo covers the grey label box.

Photos of the space are by Krista Jahnke Photography; keep the credit line if you reuse them.

## Fill in content

Search all files for `[` to find placeholders such as `[BUILDING, ROOM]` or `[TIME]`, and replace them with real text.

## Suggestion form

The site does not process forms itself. Sign up for a form service (for example Formspree) or use a Google Form, then replace `[FORM ENDPOINT]` in the `action` of the form in `contact.html` with the address it gives you.

## Hosting

The site is hosted on Cloudflare Workers. Cloudflare Workers Builds deploys both the public and admin Workers automatically on every push to `main` (deploy commands `npx wrangler deploy` and `npx wrangler deploy --env admin`). Apply new database migrations with `npx wrangler d1 migrations apply DB --remote` before merging code that needs them.

## Cloudflare hosting and admin editing

The site also runs on Cloudflare Workers (`worker/index.js`), with edits stored in a D1 database.

- Public site: https://sci65-makerspace.sci65-makerspace.workers.dev
- Admin site: https://sci65-makerspace-admin.sci65-makerspace.workers.dev

Admins open the admin site, sign in with their email and password, then use **Edit page** in the bottom toolbar. Click text to edit it, hover items to move, duplicate or delete them, and use the photo buttons to add or replace photos. **Save** publishes the page straight away; **History** restores an earlier save; **Reset page** goes back to the HTML in this repo.

On the Guides page, **+ New guide** in edit mode creates a guide page (`/guide-<name>`, from `admin/guide-template.html`) and adds its card to the list. On those custom guides, **Delete guide** removes the page and its card. On any guide page, **+ Add step** adds a step and step numbers update automatically when steps are added, moved, duplicated or deleted.

Saved edits replace a page's `<main>` content, so later changes to that part of the HTML files only show on pages that have not been edited (or after **Reset page**).

Add admins with the **Admins** button in the toolbar: it creates an invite link (one use, valid 48 hours) to send to the new admin, who sets their own password. The same dialog removes admins and changes your password. The first admin is created from a terminal: `node scripts/create-invite.mjs <email> <adminOrigin>` prints an invite link and a `wrangler d1 execute` command to run. If someone forgets their password, another admin sends them a new invite, which resets it.

Developer commands (Node 20+):

- `npx wrangler dev --env admin` — local admin site (copy `.dev.vars.example` to `.dev.vars`)
- `npx wrangler d1 migrations apply DB --remote` — apply database migrations
- `npx wrangler deploy && npx wrangler deploy --env admin` — deploy both sites
