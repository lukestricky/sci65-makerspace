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

Styles are in `css/styles.css`. The guides tab switcher is in `js/main.js`.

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

GitHub Pages cannot process forms. Sign up for a form service (for example Formspree) or use a Google Form, then replace `[FORM ENDPOINT]` in the `action` of the form in `contact.html` with the address it gives you.

## Hosting

Publish with GitHub Pages: in the repository settings, set Pages to deploy from the `main` branch, root folder. All links are relative, so the site works from a sub-path.
