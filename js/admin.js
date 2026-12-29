const $ = id => document.getElementById(id);
const el = (tag, props = {}) => Object.assign(document.createElement(tag), props);
const money = n => "₦" + n.toLocaleString("en-NG");
const say = t => { $("msg").textContent = t; if (t) setTimeout(() => { $("msg").textContent = ""; }, 5000); };
let orders = [], products = [], editing = null;

const button = (text, run) => {
  const b = el("button", { type: "button", textContent: text });
  b.onclick = async () => {
    b.disabled = true;
    try { await run(); } catch (e) { say(e.message); }
    b.disabled = false;
  };
  return b;
};

let filter = "";
const SIZES = ["XS", "S", "M", "L", "XL", "XXL", "XXXL"];
const bySize = ([a], [b]) => SIZES.indexOf(a) - SIZES.indexOf(b);
const node = (tag, className, textContent) => el(tag, { className, ...(textContent != null && { textContent }) });

function drawOrders() {
  const count = s => orders.filter(o => o.status === s).length;
  const earned = orders.filter(o => ["paid", "delivered"].includes(o.status)).reduce((t, o) => t + o.total, 0);
  $("stats").replaceChildren(...[["Waiting for payment", count("pending")], ["To deliver", count("paid")],
    ["Money received", money(earned), "money"]].map(([label, value, extra = ""]) => {
    const s = node("div", `stat ${extra}`);
    s.append(node("b", "", value), node("span", "", label));
    return s;
  }));
  $("filter").replaceChildren(...["", "pending", "paid", "delivered", "expired", "cancelled"].map(s => {
    const b = el("button", { type: "button", textContent: s || "all", ariaPressed: String(filter === s) });
    b.onclick = () => { filter = s; drawOrders(); };
    return b;
  }));
  const list = orders.filter(o => !filter || o.status === filter);
  $("orderList").replaceChildren(...list.map(o => {
    const box = node("article", "card");
    const top = node("div", "row"), sum = node("div", "row"), items = node("div", "items");
    top.append(node("h3", "", o.ref), node("span", `pill ${o.status}`, o.status));
    sum.append(node("span", "total", money(o.total)),
      node("span", "hint", new Date(o.created_at).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" })));
    for (const i of o.items) items.append(node("p", "", `${i.qty} x ${i.name}, ${i.colour}, ${i.size}`));
    const who = node("div");
    who.append(node("p", "", o.customer), node("p", "hint", `${o.phone}. ${o.address}`));
    box.append(top, sum, items, who);
    if (o.sender) box.append(node("p", "sender", `Says they paid from: ${o.sender}`));
    const row = node("div", "actions");
    const set = (status, code) => async () => { await api.setStatus(o.id, status, code); await refresh(); say(`${o.ref} marked ${status}`); };
    if (["pending", "expired"].includes(o.status)) {
      const paid = button("Mark paid", async () => {
        if (confirm(`Have you seen ${money(o.total)} in your bank app? Do not trust screenshots or SMS alerts.`)) await set("paid")();
      });
      paid.className = "primary";
      row.append(paid);
    }
    if (o.status === "paid") {
      const code = el("input", { placeholder: "Delivery code", inputMode: "numeric", maxLength: 4, ariaLabel: "Delivery code" });
      const done = button("Mark delivered", () => set("delivered", code.value.trim())());
      done.className = "primary";
      row.append(code, done);
    }
    const phone = o.phone.replace(/\D/g, "").replace(/^0/, "234");
    row.append(el("a", { className: "btn", textContent: "WhatsApp", href: `https://wa.me/${phone}`, target: "_blank", rel: "noopener" }));
    if (["pending", "paid", "expired"].includes(o.status)) {
      const cancel = button("Cancel", async () => { if (confirm(`Cancel ${o.ref}?`)) await set("cancelled")(); });
      cancel.className = "danger";
      row.append(cancel);
    }
    box.append(row);
    return box;
  }));
  if (!list.length) $("orderList").append(node("p", "empty", filter ? `No ${filter} orders.` : "No orders yet. They show here when a customer checks out."));
}

function drawProducts() {
  $("productList").replaceChildren(...products.map(p => {
    const box = node("article", "card");
    const total = p.colours.reduce((t, c) => t + Object.values(c.stock).reduce((a, b) => a + b, 0), 0);
    const head = node("div", "product"), info = node("div");
    info.append(node("h3", "", p.name), node("p", "total", money(p.price)),
      node("p", "hint", `${total} in stock. ${p.active ? "Showing in shop" : "Hidden"}`));
    head.append(el("img", { src: p.colours[0]?.image || "", alt: "" }), info);
    box.append(head);
    for (const c of p.colours) {
      const line = node("div", "colour"), dot = node("span", "dot");
      dot.style.background = c.hex; dot.title = c.colour;
      line.append(dot);
      for (const [s, n] of Object.entries(c.stock).sort(bySize)) line.append(node("span", n ? "chip" : "chip out", `${s} ${n}`));
      box.append(line);
    }
    const row = node("div", "actions");
    const change = button("Edit and add stock", async () => edit(p));
    change.className = "primary";
    const remove = button("Delete", async () => {
      if (!confirm(`Delete ${p.name}? To keep it for later, hide it instead.`)) return;
      await api.deleteProduct(p.id); await refresh();
    });
    remove.className = "danger";
    row.append(change, remove);
    box.append(row);
    return box;
  }));
}

const sizes = () => [...new Set($("productForm").sizes.value.split(",").map(s => s.trim().toUpperCase()).filter(Boolean))];

// Shrink photos before upload so the shop stays fast.
async function shrink(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 900 / bmp.width);
  const canvas = el("canvas", { width: bmp.width * k, height: bmp.height * k });
  canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return new Promise(done => canvas.toBlob(done, "image/webp", 0.8));
}

function colourRow(c) {
  const row = el("fieldset");
  row.innerHTML = `<label>Colour<input class="name" required maxlength="20"></label>
    <label>Swatch<input class="hex" type="color"></label>
    <label>Photo<input class="file" type="file" accept="image/*"></label>
    <img alt="" width="90"><div class="stock"></div>`;
  const q = s => row.querySelector(s);
  q(".name").value = c.colour; q(".hex").value = c.hex;
  if (c.image) q("img").src = c.image; else q("img").hidden = true;
  row.data = { image: c.image, was: c.stock, was_name: c.colour };
  q(".file").onchange = async e => {
    if (!e.target.files[0]) return;
    try {
      $("editError").textContent = "Uploading photo...";
      row.data.image = await api.upload(await shrink(e.target.files[0]));
      q("img").src = row.data.image; q("img").hidden = false;
      $("editError").textContent = "";
    } catch (err) { $("editError").textContent = err.message; }
  };
  row.append(button("Remove colour", async () => row.remove()));
  $("colours").append(row);
  drawStock(row);
}

function drawStock(row) {
  const box = row.querySelector(".stock");
  const typed = Object.fromEntries([...box.querySelectorAll("input")].map(i => [i.dataset.size, i.value]));
  box.replaceChildren(...sizes().map(s => {
    const label = el("label", { textContent: s });
    const input = el("input", { type: "number", min: 0, value: typed[s] ?? row.data.was[s] ?? 0 });
    input.dataset.size = s;
    label.append(input);
    return label;
  }));
}

function edit(p) {
  editing = p;
  const f = $("productForm");
  f.reset();
  f.elements.name.value = p?.name || "";
  f.fit.value = p?.fit || "";
  f.price.value = p?.price || "";
  f.active.checked = p?.active ?? true;
  f.sizes.value = [...new Set(p?.colours.flatMap(c => Object.keys(c.stock)) || ["S", "M", "L", "XL"])]
    .sort((a, b) => SIZES.indexOf(a) - SIZES.indexOf(b)).join(", ");
  $("colours").replaceChildren();
  $("editError").textContent = "";
  (p?.colours || [{ colour: "", hex: "#111111", image: "", stock: {} }]).forEach(colourRow);
  $("editor").showModal();
}

$("productForm").onsubmit = async e => {
  e.preventDefault();
  const f = e.target;
  const colours = [...$("colours").children].map(row => {
    const colour = row.querySelector(".name").value.trim().toLowerCase();
    const stock = Object.fromEntries([...row.querySelectorAll(".stock input")].map(i => {
      const n = Math.max(0, parseInt(i.value, 10) || 0);
      // Unchanged counts are sent as null so recent sales are not overwritten.
      const same = colour === row.data.was_name && row.data.was[i.dataset.size] === n;
      return [i.dataset.size, same ? null : n];
    }));
    return { colour, hex: row.querySelector(".hex").value, image: row.data.image, stock };
  });
  if (!colours.length || colours.some(c => !c.image)) return void ($("editError").textContent = "Add at least one colour, each with a photo.");
  if (new Set(colours.map(c => c.colour)).size !== colours.length) return void ($("editError").textContent = "Two colours have the same name.");
  try {
    await api.saveProduct({ id: editing?.id || "", name: f.elements.name.value.trim(), fit: f.fit.value.trim(),
      price: Number(f.price.value), active: f.active.checked, colours });
    $("editor").close(); await refresh(); say("Product saved");
  } catch (err) { $("editError").textContent = err.message; }
};

async function refresh() {
  let settings;
  [orders, products, settings] = await Promise.all([api.orders(), api.products(), api.settings()]);
  drawOrders(); drawProducts();
  if (!$("settings").hidden) return;
  for (const input of $("settingsForm").querySelectorAll("input")) input.value = settings[input.name] ?? "";
}

async function start() {
  $("login").hidden = true; $("panel").hidden = false; $("signOut").hidden = api.demo;
  await refresh();
}

$("login").onsubmit = async e => {
  e.preventDefault();
  try { await api.signIn(e.target.email.value, e.target.password.value); e.target.reset(); await start(); }
  catch (err) { say(err.message); }
};
$("signOut").onclick = async () => { await api.signOut(); location.reload(); };
$("settingsForm").onsubmit = async e => {
  e.preventDefault();
  const s = Object.fromEntries(new FormData(e.target));
  s.delivery_fee = s.delivery_fee === "" ? null : Number(s.delivery_fee);
  s.expiry_hours = Number(s.expiry_hours);
  try { await api.saveSettings(s); say("Settings saved"); } catch (err) { say(err.message); }
};
const submit = (id, run) => $(id).onsubmit = async e => {
  e.preventDefault();
  const form = e.target;
  try { await run(Object.fromEntries(new FormData(form))); form.reset(); } catch (err) { say(err.message); }
};
submit("passwordForm", async f => { await api.changeLogin(f.current, { password: f.password }); say("Password changed"); });
submit("emailForm", async f => {
  await api.changeLogin(f.current, { email: f.email });
  say("Check your email to confirm the change");
});
submit("recover", async f => {
  await api.setPassword(f.password);
  $("recover").hidden = true; say("Password saved");
  if (await api.session()) await start();
});
$("forgot").onclick = async () => {
  const email = $("login").email.value.trim();
  if (!email) return say("Enter your email first");
  try { await api.sendReset(email); say("If that email has an account, a reset link is on its way"); }
  catch (err) { say(err.message); }
};
$("loginDemo").hidden = !api.demo;
$("loginForms").hidden = api.demo;
api.onRecovery?.(() => { $("login").hidden = true; $("panel").hidden = true; $("recover").hidden = false; });
for (const tab of document.querySelectorAll("[data-tab]")) tab.onclick = () => {
  for (const t of document.querySelectorAll("[data-tab]")) {
    t.setAttribute("aria-pressed", t === tab);
    $(t.dataset.tab).hidden = t !== tab;
  }
};
$("newProduct").onclick = () => edit(null);
$("addColour").onclick = () => colourRow({ colour: "", hex: "#111111", image: "", stock: {} });
$("cancelEdit").onclick = () => $("editor").close();
$("productForm").sizes.onchange = () => [...$("colours").children].forEach(drawStock);
$("demo").hidden = !api.demo;
api.session().then(ok => ok ? start() : ($("login").hidden = false)).catch(e => say(e.message));
