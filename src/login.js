const form = document.getElementById("auth-form");
const username = document.getElementById("username");
const password = document.getElementById("password");
const submit = document.getElementById("auth-submit");
const errorBox = document.getElementById("auth-error");
const hint = document.getElementById("auth-hint");
const tabs = {
  login: document.getElementById("tab-login"),
  register: document.getElementById("tab-register"),
};
let mode = "login";

function nextPath() {
  const next = new URLSearchParams(window.location.search).get("next");
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
}

function setMode(newMode) {
  mode = newMode;
  for (const [name, tab] of Object.entries(tabs)) {
    tab.classList.toggle("active", name === mode);
    tab.setAttribute("aria-selected", String(name === mode));
  }
  submit.textContent = mode === "login" ? "Sign in" : "Create account";
  password.autocomplete =
    mode === "login" ? "current-password" : "new-password";
  hint.hidden = mode === "login";
  errorBox.hidden = true;
}

tabs.login.addEventListener("click", () => setMode("login"));
tabs.register.addEventListener("click", () => setMode("register"));

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  errorBox.hidden = true;
  submit.disabled = true;
  try {
    const response = await fetch(`/api/auth/${mode}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: username.value,
        password: password.value,
      }),
    });
    if (response.ok) {
      window.location.assign(nextPath());
      return;
    }
    const body = await response.json().catch(() => ({}));
    showError(body.error || "Something went wrong. Please try again.");
  } catch {
    showError("Could not reach the server.");
  } finally {
    submit.disabled = false;
  }
});

function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
}

fetch("/api/auth/me").then((response) => {
  if (response.ok) window.location.replace(nextPath());
});
