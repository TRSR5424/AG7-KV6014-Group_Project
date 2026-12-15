To run the fron end:

```powershell
cd frontend
npm install
npm run dev
```

It can then be accessed by opening the link shown (it will be localhost, likely `http://localhost:5173`).

You can login as a patient using:
`patient@example.test`
`Password123!`

You can login as a GP using:
`demo.gp@carepath.local`
`9UOmdNMF89OgGAe7DxGV1ZaDEsWwDBHc`

Alternitavly (if the above passwords don't work or you want a different patient account) from project root:

```powershell
cd backend
npm run seed -- patient@example.test "Password123!"
```

The seed command creates a GP account if none exists, using a randomly generated password, and prints the new GP credentials together with the single-use invite token, which can then be used to create a patient login. Note you need to go to the activate 
your account page and use the printed invite token as well as use the email entered into the seed command.