// Loads the page scripts in order. Supabase is only fetched when configured.
(() => {
  const page = document.body.classList.contains("admin") ? "admin" : "shop";
  const files = window.CONFIG.url
    ? ["https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js"]
    : ["js/seed.js"];
  for (const src of [...files, "js/api.js", `js/${page}.js`])
    document.body.append(Object.assign(document.createElement("script"), { src, async: false }));
})();
