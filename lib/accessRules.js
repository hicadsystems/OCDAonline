// Who may call each admin route. A route that isn't listed answers 403 to everyone.
const PUBLIC = "public";          // the website needs it
const VIEW = ["superadmin", "admin", "VIEWADMIN"];
const MANAGE = ["superadmin", "admin"];
const SUPER = ["superadmin"];

const RULES = {
  // Website content and sign-up lists
  "GET /static/states": PUBLIC, "GET /static/:type": PUBLIC, "GET /notices": PUBLIC, "GET /contactus": PUBLIC, "GET /faq": PUBLIC,
  // Reports
  "GET /memberledger": VIEW, "GET /member-recordledger": VIEW, "GET /monthlysummary": VIEW, "GET /stdxpenses": VIEW, "GET /incomeclass": VIEW,
  "GET /enquiry/options": VIEW, "GET /enquiry": VIEW, "GET /ocda-expenses-analysis": VIEW, "GET /ocda-income-analysis": VIEW,
  "GET /final-account": VIEW, "GET /payment-schedule": VIEW,
  // Records
  "GET /dashboard": MANAGE, "GET /ocdaexpenses": MANAGE, "GET /members": MANAGE,
  "GET /members-summary": MANAGE, "GET /member/:phone": MANAGE, "GET /ledger-entries/:phoneno": MANAGE,
  "POST /createmember": MANAGE, "PUT /member/:phone": MANAGE, "DELETE /member/:phone": MANAGE, "PUT /change-phone": MANAGE, "PUT /merge-phone": MANAGE,
  "POST /ledger-entry/:phoneno": MANAGE, "PUT /ledger-entry/:id": MANAGE, "DELETE /ledger-entry/:id": MANAGE,
  "POST /ocdaexpenses": MANAGE, "POST /generate-summary": MANAGE,
  "POST /static/:type": MANAGE, "PUT /static/:type": MANAGE, "DELETE /static/:type": MANAGE,
  "POST /stdxpenses": MANAGE, "PUT /stdxpenses": MANAGE, "DELETE /stdxpenses": MANAGE,
  "POST /incomeclass": MANAGE, "PUT /incomeclass": MANAGE, "DELETE /incomeclass": MANAGE,
  "POST /notices": MANAGE, "PUT /notices/:id": MANAGE, "DELETE /notices/:id": MANAGE, "POST /contactus": MANAGE,
  "POST /faq": MANAGE, "PUT /faq/:id": MANAGE, "DELETE /faq/:id": MANAGE,
  // Administrators
  "GET /list": SUPER, "POST /create": SUPER, "PUT /update/:id": SUPER, "DELETE /delete/:id": SUPER,
  "PATCH /activate/:id": SUPER, "PATCH /deactivate/:id": SUPER, "POST /reset-2fa/:id": SUPER,
  "GET /audit": SUPER, "GET /audit/verify": SUPER,
};

module.exports = { RULES, PUBLIC };
