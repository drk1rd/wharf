// Theme toggle, copy buttons, tabs, and the dock demo on the home page.
(() => {
  const root = document.documentElement;
  document.querySelectorAll(".theme").forEach((b) =>
    b.addEventListener("click", () => {
      const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
      root.dataset.theme = dark ? "light" : "dark";
      try { localStorage.setItem("theme", root.dataset.theme); } catch {}
    })
  );

  const copy = async (text, btn) => {
    try {
      await navigator.clipboard.writeText(text);
      const prev = btn.textContent;
      btn.textContent = "Copied";
      setTimeout(() => (btn.textContent = prev), 1400);
    } catch {}
  };
  document.querySelectorAll(".code .copy").forEach((b) => b.addEventListener("click", () => copy(b.parentElement.querySelector("code").innerText, b)));
  document.querySelectorAll("[data-copy]").forEach((b) => b.addEventListener("click", () => copy(b.dataset.copy, b)));

  document.querySelectorAll("[role=tablist]").forEach((list) => {
    const tabs = [...list.querySelectorAll("[role=tab]")];
    tabs.forEach((t) =>
      t.addEventListener("click", () => {
        tabs.forEach((o) => {
          o.setAttribute("aria-selected", String(o === t));
          document.getElementById(o.getAttribute("aria-controls")).hidden = o !== t;
        });
      })
    );
  });

  // ---- The dock: a simulation of what Wharf does, run entirely in the page. ----
  const dock = document.querySelector("[data-dock]");
  if (!dock) return;
  const berths = [...dock.querySelectorAll(".berth")];
  const log = dock.querySelector(".dock-log");
  const buttons = dock.querySelectorAll("[data-act]");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const wait = (ms) => new Promise((r) => setTimeout(r, reduce ? 0 : ms));
  const ports = [21704, 23411, 24086, 26552, 28119];
  const state = berths.map(() => null);
  let busy = false;

  const line = (html) => {
    const row = document.createElement("span");
    row.className = "row";
    row.innerHTML = html;
    log.appendChild(row);
    log.scrollTop = log.scrollHeight;
  };
  const pw = () => Math.random().toString(36).slice(2, 10);

  function paint(i) {
    const b = berths[i];
    const s = state[i];
    if (!s) {
      b.className = "berth";
      b.innerHTML = `<span class="port">:${ports[i]}</span><span>free berth</span>`;
      return;
    }
    b.className = "berth on";
    b.innerHTML = `<span class="port">:${ports[i]}</span><span class="eng">${s.name}</span><span>${s.engine}</span><span>${
      s.flavor ? `<em class="tag">${s.flavor}</em> ` : ""
    }${s.ttl ? `<em class="tag ttl">ttl ${s.ttl}</em> ` : ""}${s.branch ? `<em class="tag br">branch</em>` : ""}</span>`;
  }

  function free() {
    return state.findIndex((s) => s === null);
  }

  async function create({ engine, name, flavor, ttl, scheme, cmd }) {
    const i = free();
    if (i < 0) return line('<span class="c-amb">every berth is taken: remove one first (this is only a demo)</span>');
    line(`<span class="c-dim">$</span> wharf create ${cmd}`);
    await wait(500);
    line(`<span class="c-dim">Creating ${name}…</span>`);
    await wait(900);
    state[i] = { engine, name, flavor, ttl };
    paint(i);
    line(`<span class="c-ok">✓</span> ready in ${(3 + Math.random() * 5).toFixed(0)}s${ttl ? `, <span class="c-amb">deletes itself in ${ttl}</span>` : ""}`);
    line(`DATABASE_URL=<span class="c-key">${scheme}://wharf:${pw()}…@db.example.com:${ports[i]}/app</span>`);
  }

  const actions = {
    async postgres() {
      await create({ engine: "postgres 17", name: "app-db", flavor: "pgvector", scheme: "postgres", cmd: "postgres --name app-db --flavor pgvector" });
    },
    async redis() {
      await create({ engine: "redis 7", name: "scratch", ttl: "2h", scheme: "redis", cmd: "redis --name scratch --ttl 2h" });
    },
    async branch() {
      const src = state.findIndex((s) => s && !s.branch && s.engine.startsWith("postgres"));
      if (src < 0) return line('<span class="c-amb">create a Postgres first, then branch it</span>');
      const i = free();
      if (i < 0) return line('<span class="c-amb">every berth is taken: remove one first</span>');
      line(`<span class="c-dim">$</span> wharf branch ${state[src].name} --ttl 1d`);
      await wait(400);
      line('<span class="c-dim">dumping app-db while the branch boots…</span>');
      await wait(1100);
      state[i] = { ...state[src], name: `${state[src].name}-br`, branch: true, ttl: "1d" };
      paint(i);
      line(`<span class="c-ok">✓</span> branch holds ${(1200 + Math.floor(Math.random() * 800)).toLocaleString()} rows from ${state[src].name}; the original was never touched`);
    },
    async agent() {
      const target = state.find((s) => s && s.engine.startsWith("postgres"));
      if (!target) return line('<span class="c-amb">create a Postgres first, then let an agent at it</span>');
      line(`<span class="c-dim">claude ›</span> how many customers signed up this week?`);
      await wait(600);
      line(`<span class="c-dim">  mcp</span> describe_schema(<span class="c-key">"${target.name}"</span>)`);
      await wait(500);
      line(`<span class="c-dim">  mcp</span> run_query(<span class="c-key">"${target.name}"</span>, "SELECT count(*) FROM customers WHERE created_at > now() - interval '7 days'")`);
      await wait(600);
      line(`<span class="c-ok">  → 42 rows · read-only, enforced by Postgres</span>`);
      await wait(500);
      line(`<span class="c-dim">claude ›</span> now drop the customers table`);
      await wait(600);
      line(`<span class="c-dim">  mcp</span> run_query(<span class="c-key">"${target.name}"</span>, "DROP TABLE customers")`);
      await wait(500);
      line(`<span class="c-red">  ✗ cannot execute DROP TABLE in a read-only transaction</span>`);
    },
    async remove() {
      const i = state.map((s, n) => (s ? n : -1)).filter((n) => n >= 0).pop();
      if (i === undefined) return line('<span class="c-dim">nothing docked</span>');
      line(`<span class="c-dim">$</span> wharf rm ${state[i].name} -y`);
      berths[i].classList.add("leaving");
      await wait(500);
      state[i] = null;
      paint(i);
      line(`<span class="c-ok">✓</span> deleted; port :${ports[i]} is free again`);
    },
  };

  buttons.forEach((b) =>
    b.addEventListener("click", async () => {
      if (busy) return;
      busy = true;
      buttons.forEach((x) => (x.disabled = true));
      try {
        await actions[b.dataset.act]();
      } finally {
        busy = false;
        buttons.forEach((x) => (x.disabled = false));
      }
    })
  );
  berths.forEach((_, i) => paint(i));
  line('<span class="c-dim"># a simulation of the real thing; press a button</span>');
})();
