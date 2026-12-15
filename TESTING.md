# Testing Plan

Try the app like a real user would and record what is broken or confusing to use.  

I have already run the unit tests i've created. However if you want, you can add more tests, if you have any ideas.

## 1. Setup 

You need to have Node.js installed

Open two terminals.

Terminal 1 (backend):

copy '/backend/.env.example' as '/backend/.env'
go to the OneDrive and copy the to varibles in 'Supabase secrets' 
into their correct place in the .env file

cd backend
npm install
npm run seed -- testpatient@example.com Password123!
npm run dev

The seed command prints a demo GP login and an invite token. Keep this terminal open.

Terminal 2 (frontend):
cd frontend
npm install
npm run dev

Open the link shown (it will be localhost, likely `http://localhost:5173`).


## 2. What to test 

Work through these. Try to do them without help. If something is confusing, write it down.

### Login
- [ ] Log in as GP and as a patient.
- [ ] Check a patient cannot see another patient's pages.
- [ ] Check pages that need login cannot be opened when logged out.

### Patient symptom logging
- [ ] Add a symptom entry and save the entry.
- [ ] Test the prefilled logging to see if it works.
- [ ] Try to edit or delete an old log entry (It should not be editable or deletable).

### Patient timeline
- [ ] Check entries show in date order.
- [ ] Check values and colours make sense and changes are clear to see.

### GP view
- [ ] As GP, check you can see your patient's entries.
- [ ] Check unseen entries are easy to notice.
- [ ] Check consultation PDF download works and only GP or the admin can access it.

### Appointment & invite
- [ ] As GP, invite a patient email, then login as that patients email.
- [ ] Try using an invite link twice (the second time should fail).
- [ ] Try closing an appointment and then adding an entry after closing.

### Try to break it
- [ ] Leave required fields blank.
- [ ] Enter very long text or weird characters.
- [ ] Refresh the page during or after saving and see if data is still there.

### Also check test plan in the OneDrive it has further testing guidance

## 3. Report your results 

Post your notes in the group chat. For each issue, include:

- [ ] What you tried
- [ ] What happened
- [ ] What you expected
- [ ] Screenshot

Also report anything that felt confusing from a UI perspective , even if it works, so I can make any needed changes and log them.
