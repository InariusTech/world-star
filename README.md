# WRLD STAR

Online store and admin panel for WRLD STAR, a premium streetwear brand.

## Features

**Shop**
- Products with colours, sizes and live stock
- Bag, checkout and bank transfer with a unique order reference
- Delivery code for each order

**Admin** (`/admin.html`)
- Orders: mark paid, delivered or cancelled
- Products: add, edit, hide, upload photos and set stock
- Settings: bank account, WhatsApp number, delivery fee and order expiry

## Stack

HTML, CSS, JavaScript and Supabase (Postgres, Auth, Storage).

## Run locally

```bash
python3 -m http.server 8000
```

With the values in `js/config.js` left empty, the site runs in demo mode and keeps data in the browser.

## Go live

1. Create a Supabase project.
2. Run `supabase/schema.sql`, then `supabase/seed.sql`, in the SQL editor.
3. Under Authentication, turn off new user sign ups and add the store owner as a user.
4. Make that user an admin:
   ```sql
   insert into admins select id from auth.users where email = 'owner@example.com';
   ```
5. Add the project URL and publishable key to `js/config.js`.
6. Deploy the folder to a static host.
7. In Supabase, under Authentication and URL configuration, set the site URL and add `/admin.html` as a redirect URL. Password reset links need this.

## Security

- Row level security is on for every table.
- Order prices and stock are checked in the database.
- Never put the Supabase secret key in this repository.
