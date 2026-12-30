/* Member password reset: a one-time code first, then the new password. */
document.addEventListener("DOMContentLoaded", () => {
  const O = window.OCDA;
  const form = document.querySelector("main form");
  const input = document.getElementById("phoneNumber"), second = document.getElementById("secondStep");
  const btn = form.querySelector("button[type=submit]");

  const prefill = sessionStorage.getItem("prefillPhoneNumber");
  if (prefill) { input.value = prefill; sessionStorage.removeItem("prefillPhoneNumber"); }

  async function send(url, body, then) {
    O.setBusy(btn, true, "Please wait…");
    try {
      const r = await O.api(url, { method: "POST", body });
      O.setBusy(btn, false);
      then(r);
    } catch (err) {
      O.setBusy(btn, false);
      if (err.field && document.getElementById(err.field)) O.setFieldError(err.field, err.message);
      else O.showAlert("resetAlert", err.message, "error");
    }
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    O.clearFieldErrors(form);
    O.hideAlert("resetAlert");
    const who = input.value.trim();
    if (!O.validPhone(who)) { O.setFieldError("phoneNumber", "Enter a Nigerian mobile number, e.g. 08012345678."); return; }

    if (second.hidden) {
      send("/api/forgot-password", { phoneNumber: who }, (r) => {
        O.showAlert("resetAlert", r.message, "info");
        second.hidden = false; input.readOnly = true; btn.textContent = "Set new password";
        form.code.focus();
      });
      return;
    }
    const code = form.code.value.trim(), newPassword = form.newPassword.value;
    let ok = true;
    if (!code) { O.setFieldError("code", "Enter the code we sent."); ok = false; }
    if (newPassword.length < 8) { O.setFieldError("newPassword", "Use at least 8 characters."); ok = false; }
    if (newPassword !== form.confirmPassword.value) { O.setFieldError("confirmPassword", "The passwords don't match."); ok = false; }
    if (ok) send("/api/reset-password", { phoneNumber: who, code, newPassword }, () => { location.href = "/member.html?reset=1"; });
  });
});
