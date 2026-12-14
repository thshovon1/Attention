// Fake app screenshots for thumbnails and the Studio canvas. Each scene is drawn at a fixed width (default 1200px)
// and scaled to fit its .shot container, so it reads like a real capture at any size.
// Usage: <div class="shot" data-scene="dash" [data-w="1200"]>[optional .ann overlay in scene pixels]</div>

const avatar = (i, s = 22) => `<i class="av av${i % 6}" style="width:${s}px;height:${s}px"></i>`;
const spark = (pts, w = 120, h = 32) => {
  const max = Math.max(...pts), min = Math.min(...pts), step = w / (pts.length - 1);
  return pts.map((p, i) => `${(i * step).toFixed(1)},${(h - ((p - min) / (max - min || 1)) * h).toFixed(1)}`).join(' ');
};

function chart(w, h, a, b) {
  const pa = spark(a, w, h - 20), pb = spark(b, w, h - 20);
  const grid = [0, 1, 2, 3].map((i) => `<line x1="0" x2="${w}" y1="${(i * (h - 20)) / 3}" y2="${(i * (h - 20)) / 3}" />`).join('');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const labels = months.map((m, i) => `<text x="${(i * w) / 11}" y="${h - 2}" text-anchor="${i ? (i === 11 ? 'end' : 'middle') : 'start'}">${m}</text>`).join('');
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
    <defs><linearGradient id="fa" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3b6cf6" stop-opacity=".18"/><stop offset="1" stop-color="#3b6cf6" stop-opacity="0"/></linearGradient></defs>
    <g class="grid">${grid}</g>
    <polygon points="0,${h - 20} ${pa} ${w},${h - 20}" fill="url(#fa)"/>
    <polyline points="${pb}" class="lb"/><polyline points="${pa}" class="la"/>
    <g class="lbl">${labels}</g></svg>`;
}

const scenes = {
  dash: () => `
    <div class="s-dash">
      <aside><div class="logo"><b></b>Northwind</div>
        ${['Overview', 'Revenue', 'Customers', 'Subscriptions', 'Invoices', 'Reports'].map((n, i) => `<div class="nav${i === 1 ? ' on' : ''}"><i></i>${n}</div>`).join('')}
        <div class="sp"></div><div class="nav"><i></i>Settings</div>
        <div class="me">${avatar(2, 26)}<div><b>Maya Okafor</b><small>Finance</small></div></div>
      </aside>
      <main>
        <header><div><small>Analytics</small><h1>Revenue</h1></div><div class="pills"><span>Last 12 months</span><span>All plans</span><span class="dark">Export</span></div></header>
        <div class="kpis">
          ${[['Monthly recurring revenue', '$482.6k', '+8.2%'], ['Active customers', '3,214', '+126'], ['Net revenue retention', '118%', '+3 pts'], ['Churn', '1.9%', '-0.4 pts']].map(([l, v, d]) => `<div class="kpi"><small>${l}</small><b>${v}</b><em>${d} vs last month</em></div>`).join('')}
        </div>
        <section class="panel"><div class="ph"><b>Revenue over time</b><span class="lg"><i class="a"></i>2026<i class="b"></i>2025</span></div>
          ${chart(1004, 220, [210, 228, 236, 251, 262, 270, 301, 318, 334, 362, 401, 482], [160, 168, 175, 181, 190, 198, 205, 214, 222, 236, 244, 251])}</section>
        <section class="panel tbl"><div class="ph"><b>Top accounts</b><span class="link">View all</span></div>
          <div class="tr th"><span>Account</span><span>Plan</span><span>MRR</span><span>Owner</span><span>Renewal</span></div>
          ${[['Halcyon Labs', 'Enterprise', '$24,800', 'r.chen@halcyon.io', 'Mar 2027'], ['Fernway Studio', 'Business', '$12,450', 'ana@fernway.co', 'Jan 2027'], ['Quanta Freight', 'Enterprise', '$11,900', 'ops@quanta.com', 'Jun 2027'], ['Bluecrest Health', 'Business', '$9,320', 'm.diaz@bluecrest.org', 'Feb 2027']].map((r, i) => `<div class="tr">${avatar(i + 1, 20)}<span><b>${r[0]}</b></span><span><em class="tag">${r[1]}</em></span><span>${r[2]}</span><span class="mail">${r[3]}</span><span>${r[4]}</span></div>`).join('')}
        </section>
      </main>
    </div>`,

  design: () => `
    <div class="s-design">
      <div class="top"><span class="dots"><i></i><i></i><i></i></span><b>Checkout redesign</b><span class="tabs"><span class="on">Design</span><span>Prototype</span></span><span class="share">Share</span></div>
      <div class="body">
        <aside class="layers"><small>Layers</small>${['Checkout / Mobile', 'Header', 'Order summary', 'Line item', 'Line item', 'Promo code', 'Pay button', 'Footer'].map((n, i) => `<div class="ly${i === 6 ? ' on' : ''}" style="padding-left:${i ? 24 : 10}px"><i></i>${n}</div>`).join('')}</aside>
        <div class="canvas">
          <div class="frame"><small>Checkout / Mobile</small>
            <div class="phone"><div class="ph-h"><b>Order summary</b><span>2 items</span></div>
              <div class="item"><i class="th t1"></i><div><b>Linen overshirt</b><small>Sand / M</small></div><span>$128</span></div>
              <div class="item"><i class="th t2"></i><div><b>Canvas tote</b><small>Natural</small></div><span>$46</span></div>
              <div class="promo">Promo code<span>Apply</span></div>
              <div class="tot"><span>Total</span><b>$174.00</b></div>
              <div class="pay sel">Pay $174.00</div></div></div>
          <div class="frame f2"><small>Checkout / Done</small><div class="phone done"><i class="ok"></i><b>Order placed</b><small>We sent a receipt to your email.</small><div class="pay ghost">Track order</div></div></div>
        </div>
        <aside class="props"><small>Pay button</small>
          ${[['W', '327'], ['H', '48'], ['Radius', '12'], ['Fill', '#111827'], ['Text', 'Inter 15 / 600']].map(([k, v]) => `<div class="pr"><span>${k}</span><b>${v}</b></div>`).join('')}
          <small>Auto layout</small><div class="pr"><span>Gap</span><b>8</b></div><div class="pr"><span>Padding</span><b>16 24</b></div></aside>
      </div>
    </div>`,

  docs: () => `
    <div class="s-docs">
      <header><b class="lg">Relay<span>docs</span></b><span class="srch">Search documentation</span><span class="nav">Guides</span><span class="nav on">API reference</span><span class="nav">Changelog</span></header>
      <div class="body">
        <aside>${['Introduction', 'Authentication', 'Errors', 'Pagination'].map((n) => `<div>${n}</div>`).join('')}<small>Resources</small>${['Messages', 'Channels', 'Webhooks', 'Events', 'Users'].map((n) => `<div class="${n === 'Webhooks' ? 'on' : ''}">${n}</div>`).join('')}</aside>
        <article><small>API reference</small><h1>Create a webhook endpoint</h1>
          <p>Webhook endpoints receive a signed <code>POST</code> request each time an event happens in your workspace. Endpoints must respond with a <code>2xx</code> status within 10 seconds, or the delivery is retried with exponential backoff for up to three days.</p>
          <h2>Parameters</h2>
          ${[['url', 'string', 'The HTTPS address that receives events.'], ['events', 'array', 'Event types to subscribe to, such as message.created.'], ['description', 'string', 'Shown in the dashboard next to the endpoint.']].map(([n, t, d]) => `<div class="param"><code>${n}</code><em>${t}</em><span>${d}</span></div>`).join('')}
        </article>
        <div class="code"><div class="ch"><span class="on">cURL</span><span>Node</span><span>Python</span></div>
<pre><span class="k">curl</span> https://api.relay.dev/v1/webhooks \\
  -u <span class="s">sk_live_••••••••</span>: \\
  -d url=<span class="s">"https://acme.com/hooks"</span> \\
  -d <span class="s">"events[]=message.created"</span>

<span class="c"># Response</span>
{
  <span class="p">"id"</span>: <span class="s">"we_1Q8ZtK2eZvKY"</span>,
  <span class="p">"status"</span>: <span class="s">"enabled"</span>,
  <span class="p">"secret"</span>: <span class="s">"whsec_••••••"</span>
}</pre></div>
      </div>
    </div>`,

  board: () => `
    <div class="s-board">
      <aside><div class="ws"><b></b>Orbit</div>${['Inbox', 'My issues', 'Projects', 'Views'].map((n) => `<div>${n}</div>`).join('')}<small>Teams</small>${['Platform', 'Mobile', 'Growth'].map((n, i) => `<div class="${i ? '' : 'on'}"><i class="t${i}"></i>${n}</div>`).join('')}</aside>
      <main><header><b>Platform</b><span>Board</span><span class="f">Filter</span></header>
        <div class="cols">${[
          ['Todo', 4, [['PLT-412', 'Rate limit the export endpoint', 'High'], ['PLT-418', 'Move session store to Redis 7', 'Medium'], ['PLT-421', 'Audit log retention setting', 'Low']]],
          ['In progress', 3, [['PLT-398', 'Streaming responses for search', 'Urgent'], ['PLT-405', 'Retry failed webhook deliveries', 'High']]],
          ['In review', 2, [['PLT-389', 'SSO: support SCIM groups', 'Medium'], ['PLT-401', 'Faster cold starts on edge', 'High']]],
          ['Done', 12, [['PLT-377', 'Postgres 17 upgrade', 'Medium'], ['PLT-380', 'Remove legacy billing API', 'Low']]],
        ].map(([t, n, cards], ci) => `<div class="col"><div class="ch"><i class="st s${ci}"></i>${t}<span>${n}</span></div>${cards.map(([id, ti, p], k) => `<div class="card"><small>${id}</small><b>${ti}</b><div class="mt"><em class="p ${p.toLowerCase()}">${p}</em>${avatar(ci + k, 18)}</div></div>`).join('')}</div>`).join('')}</div>
      </main>
    </div>`,

  pricing: () => `
    <div class="s-pricing">
      <nav><b class="lg"><i></i>Fathom</b><span>Product</span><span>Customers</span><span>Pricing</span><span>Docs</span><em>Start free</em></nav>
      <h1>Simple pricing that grows with you</h1><p>Every plan includes unlimited projects, SSO and a 14-day trial.</p>
      <div class="tiers">${[['Starter', '$0', 'For side projects', ['3 seats', '10k events / month', 'Community support']], ['Team', '$24', 'For growing teams', ['Unlimited seats', '1M events / month', 'Priority support', 'Audit log']], ['Scale', '$89', 'For large organisations', ['SAML and SCIM', '25M events / month', 'Dedicated manager']]].map(([n, p, d, f], i) => `<div class="tier${i === 1 ? ' hl' : ''}"><b>${n}</b><small>${d}</small><div class="pr">${p}<span>/ seat / mo</span></div><div class="cta">${i === 1 ? 'Start trial' : 'Get started'}</div>${f.map((x) => `<div class="ft">${x}</div>`).join('')}</div>`).join('')}</div>
    </div>`,

  calendar: () => `
    <div class="s-cal">
      <header><b>December 2026</b><span class="wk">Week 51</span><span class="today">Today</span></header>
      <div class="grid"><div class="days"><span></span>${['Mon 14', 'Tue 15', 'Wed 16', 'Thu 17', 'Fri 18'].map((d, i) => `<span class="${i ? '' : 'on'}">${d}</span>`).join('')}</div>
        <div class="hours">${['9', '10', '11', '12', '1', '2', '3', '4'].map((h) => `<div><small>${h}</small></div>`).join('')}
          ${[[0, 0, 1, 'Design review', 'b'], [0, 3, 1.5, 'Customer call: Halcyon', 'g'], [1, 1, 2, 'Focus: Q1 planning', 'y'], [2, 0, .5, 'Stand-up', 'b'], [2, 2, 1, 'Interview, frontend', 'r'], [3, 4, 2, 'Offsite prep', 'g'], [4, 1, 1, 'Roadmap sync', 'b'], [4, 5, 1, 'Retro', 'y'], [1, 5, 1, 'Hiring panel', 'r']].map(([d, t, l, n, c]) => `<div class="ev ${c}" style="left:calc(64px + ${d} * (100% - 64px) / 5 + 4px);top:${t * 64 + 2}px;height:${l * 64 - 4}px">${n}<small>${9 + t > 12 ? 9 + t - 12 : 9 + t}:00</small></div>`).join('')}</div></div>
    </div>`,

  team: () => `
    <div class="s-team">
      <aside>${['General', 'Members', 'Billing', 'Security', 'Integrations', 'API keys'].map((n, i) => `<div class="${i === 1 ? 'on' : ''}">${n}</div>`).join('')}</aside>
      <main><h1>Members</h1><p>Invite people to your workspace and choose what they can do.</p>
        <div class="inv"><span>name@company.com</span><b>Invite</b></div>
        ${[['Maya Okafor', 'Owner'], ['Jonas Weber', 'Admin'], ['Priya Raman', 'Member'], ['Tomás Ruiz', 'Member'], ['Aiko Tanaka', 'Guest']].map(([n, r], i) => `<div class="mem">${avatar(i, 32)}<div><b>${n}</b><small>${n.split(' ')[0].toLowerCase()}@northwind.io</small></div><span class="role">${r}</span></div>`).join('')}
      </main>
    </div>`,
};

// a recording frame: a scene plus the pointer and an optional camera bubble
const cursor = (x, y) => `<svg class="cur" style="left:${x}px;top:${y}px" viewBox="0 0 24 24" width="34" height="34"><path d="M4 2.5 19.5 12l-7 1.6L9 20.5z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>`;

// an annotation covers the union of the scene elements it names (data-on), grown by data-pad, in scene pixels
function place(a, scn) {
  const o = scn.getBoundingClientRect(), pad = +a.dataset.pad || 0;
  const rs = [...scn.querySelectorAll(a.dataset.on)].map((e) => e.getBoundingClientRect());
  const l = Math.min(...rs.map((r) => r.left)) - o.left - pad, t = Math.min(...rs.map((r) => r.top)) - o.top - pad;
  Object.assign(a.style, { left: `${l}px`, top: `${t}px`,
    width: `${Math.max(...rs.map((r) => r.right)) - o.left + pad - l}px`, height: `${Math.max(...rs.map((r) => r.bottom)) - o.top + pad - t}px` });
}

function mount(el) {
  const w = +el.dataset.w || 1200;
  const scn = document.createElement('div');
  scn.className = 'scn';
  scn.style.width = `${w}px`;
  scn.innerHTML = scenes[el.dataset.scene]();
  if (el.dataset.cursor) { const [x, y] = el.dataset.cursor.split(','); scn.insertAdjacentHTML('beforeend', cursor(x, y)); }
  if (el.dataset.cam !== undefined) scn.insertAdjacentHTML('beforeend', '<div class="cam"><i></i></div>');
  scn.append(...el.querySelectorAll(':scope > .ann'));
  el.prepend(scn);
  scn.querySelectorAll('.ann[data-on]').forEach((a) => place(a, scn));
  const fit = () => {
    const s = el.clientWidth / w;
    scn.style.transform = `scale(${s})`;
    if (el.dataset.h === 'auto') el.style.height = `${scn.offsetHeight * s}px`;
  };
  fit();
  new ResizeObserver(fit).observe(el);
}

document.querySelectorAll('.shot[data-scene]').forEach(mount);
