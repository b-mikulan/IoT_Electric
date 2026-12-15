const $ = (selector) => document.querySelector(selector);
const message = $("#message");
const error = $("#error");

async function start() {
  const res = await fetch("/api/session");
  if (!res.ok) throw new Error("Provjeri vezu s monitorom i osvježi stranicu.");
  const { user, configured, local } = await res.json();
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
    const button = form.querySelector("button");
    button.disabled = true;
    error.textContent = "";
    try {
      const res = await fetch("/api/" + form.id, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(new FormData(form))),
      });
      if (!res.ok) {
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
