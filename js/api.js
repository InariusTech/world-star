// One data layer for both pages: Supabase when configured, this device otherwise.
(() => {
  const { url, key } = window.CONFIG;
  const fail = m => { throw new Error(m); };

  if (url && key) {
    const sb = window.supabase.createClient(url, key);
    const ok = ({ data, error }) => error ? fail(error.message) : data;
    window.api = {
      demo: false,
      async settings() { return ok(await sb.from("settings").select("*").single()); },
      async products() {
        const rows = ok(await sb.from("products").select("*, product_colours(*, variants(*))").order("created_at").order("id"));
        return rows.map(p => ({ ...p, colours: p.product_colours.sort((a, b) => a.position - b.position)
          .map(c => ({ colour: c.colour, hex: c.hex, image: c.image,
            stock: Object.fromEntries(c.variants.map(v => [v.size, v.stock])) })) }));
      },
      async placeOrder(o) { return ok(await sb.rpc("place_order",
        { p_customer: o.name, p_phone: o.phone, p_address: o.address, p_items: o.items })); },
      async markSent(ref, phone, sender) { ok(await sb.rpc("mark_sent", { p_ref: ref, p_phone: phone, p_sender: sender })); },
      async session() { return (await sb.auth.getSession()).data.session && ok(await sb.rpc("is_admin")); },
      async signIn(email, password) {
        ok(await sb.auth.signInWithPassword({ email, password }));
        if (!ok(await sb.rpc("is_admin"))) { await sb.auth.signOut(); fail("This account is not an admin"); }
      },
      async signOut() { await sb.auth.signOut(); },
      async changeLogin(current, change) {
        const { user } = ok(await sb.auth.getUser());
        const { error } = await sb.auth.signInWithPassword({ email: user.email, password: current });
        if (error) fail("Your current password is wrong");
        ok(await sb.auth.updateUser(change, { emailRedirectTo: location.href.split("#")[0] }));
      },
      async sendReset(email) { ok(await sb.auth.resetPasswordForEmail(email, { redirectTo: location.href.split("#")[0] })); },
      onRecovery(run) { sb.auth.onAuthStateChange(event => { if (event === "PASSWORD_RECOVERY") run(); }); },
      async setPassword(password) { ok(await sb.auth.updateUser({ password })); },
      async orders() {
        ok(await sb.rpc("expire_orders"));
        return ok(await sb.from("orders").select("*, order_log(status, at)").order("created_at", { ascending: false }).limit(200));
      },
      async setStatus(id, status, code) { ok(await sb.rpc("set_order_status", { p_id: id, p_status: status, p_code: code || null })); },
      async saveProduct(p) { ok(await sb.rpc("save_product", { p })); },
      async deleteProduct(id) { ok(await sb.from("products").delete().eq("id", id)); },
      async saveSettings(s) { ok(await sb.from("settings").update(s).eq("id", 1).select().single()); },
      async upload(blob) {
        const name = `${crypto.randomUUID()}.${blob.type.split("/")[1]}`;
        ok(await sb.storage.from("products").upload(name, blob, { contentType: blob.type }));
        return sb.storage.from("products").getPublicUrl(name).data.publicUrl;
      }
    };
    return;
  }

  // Demo mode: same rules, saved in this browser. Not secure, for preview only.
  let db;
  try { db = JSON.parse(localStorage.getItem("demo")); } catch {}
  db ||= { products: structuredClone(window.SEED), orders: [],
    settings: { whatsapp: "2349021090939", bank: "", account_name: "", account_number: "", delivery_fee: null, expiry_hours: 2 } };
  const save = () => { try { localStorage.setItem("demo", JSON.stringify(db)); } catch {} };
  const move = (items, sign) => {
    const cell = i => db.products.find(p => p.id === i.product_id)?.colours.find(c => c.colour === i.colour);
    if (sign < 0) {
      const need = {};
      for (const i of items) {
        const k = [i.product_id, i.colour, i.size].join();
        need[k] = (need[k] || 0) + i.qty;
        if ((cell(i)?.stock[i.size] || 0) < need[k]) fail(`${i.name} (${i.colour}, ${i.size}) is out of stock`);
      }
    }
    for (const i of items) if (cell(i)) cell(i).stock[i.size] += sign * i.qty;
  };
  const log = (o, status) => { o.status = status; o.order_log.push({ status, at: new Date().toISOString() }); };
  const expire = () => db.orders.filter(o => o.status === "pending" && !o.sender && new Date(o.expires_at) < new Date())
    .forEach(o => { move(o.items, 1); log(o, "expired"); });
  window.api = {
    demo: true,
    async settings() { return { ...db.settings }; },
    async products() { return structuredClone(db.products); },
    async placeOrder(o) {
      expire();
      const items = o.items.map(i => {
        const p = db.products.find(p => p.id === i.product_id && p.active) || fail("An item in your bag is no longer sold");
        return { ...i, name: p.name, price: p.price };
      });
      move(items, -1);
      const fee = db.settings.delivery_fee;
      const order = { id: crypto.randomUUID(), ref: "WS" + crypto.randomUUID().slice(0, 8).toUpperCase(),
        customer: o.name, phone: o.phone, address: o.address, items, delivery_fee: fee,
        total: items.reduce((t, i) => t + i.price * i.qty, fee || 0),
        code: String(Math.floor(Math.random() * 10000)).padStart(4, "0"),
        created_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + db.settings.expiry_hours * 36e5).toISOString(), order_log: [] };
      log(order, "pending"); db.orders.unshift(order); save();
      return { ref: order.ref, total: order.total, delivery_fee: fee, code: order.code, hours: db.settings.expiry_hours };
    },
    async markSent(ref, phone, sender) { db.orders.find(o => o.ref === ref).sender = sender; save(); },
    async session() { return true; },
    async signIn() {},
    async signOut() {},
    async orders() { expire(); save(); return structuredClone(db.orders); },
    async setStatus(id, status, code) {
      const o = db.orders.find(o => o.id === id);
      if (status === "delivered" && code !== o.code) fail("Wrong delivery code");
      if (o.status === "expired" && status === "paid") move(o.items, -1);
      if (["pending", "paid"].includes(o.status) && status === "cancelled") move(o.items, 1);
      log(o, status); save();
    },
    async saveProduct(p) {
      const old = db.products.find(x => x.id === p.id);
      for (const c of p.colours) for (const s in c.stock)
        c.stock[s] ??= old?.colours.find(x => x.colour === c.colour)?.stock[s] ?? 0;
      if (old) Object.assign(old, p); else db.products.push({ ...p, id: crypto.randomUUID() });
      save();
    },
    async deleteProduct(id) { db.products = db.products.filter(p => p.id !== id); save(); },
    async saveSettings(s) { Object.assign(db.settings, s); save(); },
    async upload(blob) {
      return new Promise(done => { const r = new FileReader(); r.onload = () => done(r.result); r.readAsDataURL(blob); });
    }
  };
})();
