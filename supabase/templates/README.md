# E-mails Supabase sends for sign-in

Paste each file into Supabase → Authentication → Emails → Templates, with the subject below. The
logo is served by the website (`apps/web/public/email/logo.png`). Passwords are not used, so the
"Reset password" template stays as it is.

| Supabase template | File | Subject |
|---|---|---|
| Magic Link | `magic-link.html` | Your Homesty sign-in link and code |
| Confirm signup | `confirm-signup.html` | Welcome to Homesty: confirm your e-mail address |
| Invite user | `invite.html` | You are invited to Homesty |
| Change Email Address | `change-email.html` | Confirm your new e-mail address for Homesty |
| Reauthentication | `reauthentication.html` | Your Homesty confirmation code |

A new address signing in for the first time gets "Confirm signup"; a known one gets "Magic Link".
Both carry the button (website) and the code (app).
