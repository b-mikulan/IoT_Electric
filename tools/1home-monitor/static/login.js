const $ = (selector) => document.querySelector(selector);
const message = $("#message");
const error = $("#error");

async function start() {
  const res = await fetch("/api/session");
  if (!res.ok) throw new Error("Provjeri vezu s monitorom i osvježi stranicu.");
  const { user, configured, local } = await res.json();
  if (user && (user.must_change_password || location.pathname === "/password")) {
    const form = $("#password");
    const first = Boolean(user.must_change_password);
    $("#heading").textContent = first ? "Postavi svoju lozinku" : "Promijeni lozinku";
    message.textContent = `Za račun ${user.username} odaberi novu lozinku od najmanje 15 znakova. ` +
      (first ? "Nakon spremanja privremena lozinka prestaje vrijediti." : "Ostali uređaji bit će odjavljeni.");
    form.elements.username.value = user.username;
    $("#current-label").hidden = form.elements.current.disabled = first;
    $("#cancel-password").textContent = first ? "Odjava" : "Odustani";
    $("#cancel-password").addEventListener("click", async () => {
      if (!first) return location.replace("/");
      try {
        await fetch("/api/logout", { method: "POST" });
        location.replace("/login");
      } catch {
        error.textContent = "Odjava nije uspjela. Pokušaj ponovno.";
      }
    });
    form.hidden = false;
    (first ? form.elements.password : form.elements.current).focus();
    return;
  }
  if (user) return location.replace("/");
  if (!configured && !local) {
    message.textContent = "Administrator još nije postavio račune. Pokušaj kasnije.";
    return;
  }
  if (!configured) {
    $("#heading").textContent = "Postavljanje računa";
    message.textContent = "Admin upravlja stanovima i tagovima. Pregled može vidjeti i provjeriti stanje. Odaberi dvije različite lozinke s najmanje 15 znakova.";
  } else {
    message.textContent = "";
  }
  const form = $(configured ? "#login" : "#setup");
  form.hidden = false;
  form.querySelector("input").focus();
}

for (const form of document.forms) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (form.id === "password" && form.elements.password.value !== form.elements.repeat.value) {
      error.textContent = "Lozinke se ne podudaraju.";
      return;
    }
    const button = form.querySelector("button");
    button.disabled = true;
    error.textContent = "";
    try {
      const data = new FormData(form);
      data.delete("repeat");
      const res = await fetch("/api/" + form.id, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(data)),
      });
      if (!res.ok) {
        if (form.id === "password" && res.status === 401) return location.replace("/login");
        const data = await res.json().catch(() => ({}));
        error.textContent = data.error || "Pokušaj ponovno.";
        return;
      }
      form.reset();
      location.replace(form.id === "setup" ? "/login" : "/");
    } catch {
      error.textContent = "Provjeri vezu s monitorom i pokušaj ponovno.";
    } finally {
      button.disabled = false;
    }
  });
}
start().catch((e) => { error.textContent = e.message; });
