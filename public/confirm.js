// One click from the email: a real browser confirms the subscription as soon as the page opens.
// Mail scanners that only fetch the link don't run scripts, so they can't confirm anything.
const form = document.getElementById('confirm-form');
if (form) {
  if (form.requestSubmit) form.requestSubmit();
  else form.submit();
}
