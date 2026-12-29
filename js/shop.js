const $ = id => document.getElementById(id);
const el = (tag, props = {}) => Object.assign(document.createElement(tag), props);
const money = n => "₦" + n.toLocaleString("en-NG");
let products = [], settings = {}, bag = [];
const link = text => `https://wa.me/${settings.whatsapp}?text=${encodeURIComponent(text)}`;

try { bag = JSON.parse(localStorage.getItem("bag")) || []; } catch {}

const find = i => {
  const p = products.find(p => p.id === i.product_id);
  const c = p?.colours.find(c => c.colour === i.colour);
  return c && { p, c };
};
const inBag = (id, colour, size) => bag.filter(i => i.product_id === id && i.colour === colour && i.size === size).length;

function card(p) {
  let c = p.colours.find(c => Object.values(c.stock).some(n => n > 0)) || p.colours[0];
  const node = el("article", { className: "item" });
  node.innerHTML = `<img loading="lazy"><h3></h3><p></p><div class="swatches"></div>
    <div class="row"><select aria-label="Size"></select><button type="button" class="btn">Add to bag</button></div>`;
  const img = node.querySelector("img"), size = node.querySelector("select"), add = node.querySelector(".btn");
  node.querySelector("h3").textContent = p.name;
  node.querySelector("p").textContent = `${p.fit}. ${money(p.price)}`;
  const show = () => {
    img.src = c.image; img.alt = `${p.name} in ${c.colour}`;
    const left = Object.entries(c.stock).filter(([s, n]) => n - inBag(p.id, c.colour, s) > 0).map(([s]) => s);
    const order = ["XS", "S", "M", "L", "XL", "XXL", "XXXL"];
    left.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    size.replaceChildren(...left.map(s => el("option", { textContent: s })));
    size.hidden = !left.length;
    add.disabled = !left.length;
    add.textContent = left.length ? "Add to bag" : "Sold out";
    node.querySelectorAll(".swatches button").forEach(b => b.setAttribute("aria-pressed", b.title === c.colour));
  };
  for (const x of p.colours) {
    const b = el("button", { type: "button", title: x.colour, ariaLabel: x.colour });
    b.style.background = x.hex;
    b.onclick = () => { c = x; show(); };
    node.querySelector(".swatches").append(b);
  }
  add.onclick = () => {
    if (bag.length >= 10) return alert("You can order up to 10 items at once.");
    bag.push({ product_id: p.id, colour: c.colour, size: size.value });
    show(); render(); openBag();
  };
  show();
  return node;
}

function render() {
  bag = bag.filter(find);
  try { localStorage.setItem("bag", JSON.stringify(bag)); } catch {}
  $("count").textContent = bag.length;
  $("items").replaceChildren(...bag.map((i, n) => {
    const { p, c } = find(i);
    const li = el("li");
    li.append(el("img", { src: c.image, alt: "" }),
      el("span", { textContent: `${p.name}, ${i.colour}, ${i.size}. ${money(p.price)}` }));
    const x = el("button", { type: "button", textContent: "Remove" });
    x.onclick = () => { bag.splice(n, 1); render(); draw(); };
    li.append(x);
    return li;
  }));
  const sum = bag.reduce((t, i) => t + find(i).p.price, settings.delivery_fee || 0);
  const fee = settings.delivery_fee == null ? "Delivery fee not included." : `Includes ${money(settings.delivery_fee)} delivery.`;
  $("total").textContent = bag.length ? `Total: ${money(sum)}. ${fee}` : "Your bag is empty. Pick a tee to start.";
  $("order").hidden = !bag.length;
  $("pay").hidden = true;
}

const draw = () => $("products").replaceChildren(...products.filter(p => p.active && p.colours.length).map(card));
function openBag() { if (!$("bag").open) $("bag").showModal(); }

function payment(o, customer) {
  const ready = settings.bank && settings.account_name && settings.account_number;
  const box = el("div", { className: "account" });
  const line = (text, tag = "p") => box.append(el(tag, { textContent: text }));
  line(`Order ${o.ref}`, "h3");
  if (ready) {
    line(`Transfer exactly ${money(o.total)} to:`);
    line(`${settings.bank}, ${settings.account_name}`);
    line(settings.account_number, "h3");
    line(`Use ${o.ref} as your narration. Pay within ${o.hours} hours or the order expires.`);
  } else line(`Your total is ${money(o.total)}. Send your order on WhatsApp to get our account details.`);
  line(`Delivery code: ${o.code}. Keep it. Give it to the rider only when you receive your items.`);
  line("We process your order after we confirm the money in our account.");

  const label = el("label", { textContent: "Name on the sending account" });
  const sender = el("input", { autocomplete: "name" });
  label.append(sender);
  const error = el("p", { className: "error", role: "alert" });
  const msg = () => `Order ${o.ref}\n${customer.lines}\nTotal: ${money(o.total)}\nName: ${customer.name}\nPhone: ${customer.phone}\nAddress: ${customer.address}`;
  const wa = el("a", { className: "btn", target: "_blank", rel: "noopener", textContent: "Send order on WhatsApp", href: link(msg()) });
  if (!ready) { $("pay").replaceChildren(box, wa); return; }
  const paid = el("button", { type: "button", className: "btn", textContent: "I have paid" });
  paid.onclick = async () => {
    try {
      await api.markSent(o.ref, customer.phone, sender.value.trim());
      wa.href = link(`${msg()}\nSender account name: ${sender.value.trim()}`);
      paid.replaceWith(el("p", { textContent: "Noted. We will confirm your payment." }), wa);
      label.remove(); error.remove();
    } catch (e) { error.textContent = e.message; }
  };
  $("pay").replaceChildren(box, label, error, paid);
}

async function load() {
  [products, settings] = await Promise.all([api.products(), api.settings()]);
  render(); draw();
  $("wa").href = link("Hello WRLD STAR, I have a question.");
}

$("openBag").onclick = openBag;
$("closeBag").onclick = () => $("bag").close();
$("order").onsubmit = async e => {
  e.preventDefault();
  const button = e.target.querySelector(".btn");
  const f = Object.fromEntries(new FormData(e.target));
  const lines = bag.map(i => `${find(i).p.name}, ${i.colour}, ${i.size}`).join("\n");
  button.disabled = true; $("orderError").textContent = "";
  try {
    const o = await api.placeOrder({ ...f, items: bag.map(i => ({ ...i, qty: 1 })) });
    bag = []; await load();
    payment(o, { ...f, lines });
    $("total").textContent = ""; $("pay").hidden = false;
    e.target.reset();
  } catch (err) { $("orderError").textContent = err.message; }
  button.disabled = false;
};
load().catch(() => $("products").replaceChildren(el("p", { textContent: "The shop could not load. Refresh the page." })));
