'use strict';

(() => {
  const STORE = 'myproxyrules-workbench-v1';
  const LAST = 'myproxyrules-last-valid-v1';
  const networkNames = new Set([
    'Strict DNS Check',
    'Direct Domestic Services',
    'TUN',
    'Domain Sniffing',
    'IPv6',
    'Allow LAN',
    'Block PCDN',
    'Block Proxy QUIC',
  ]);
  const files = new Map();
  const $ = (selector) => document.querySelector(selector);
  const node = (tag, className, text) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  let stored = {};
  try {
    stored = JSON.parse(localStorage.getItem(STORE) || '{}');
  } catch {
    stored = {};
  }
  const DNS_CN_DEFAULT = ['ali', 'tencent'];
  const DNS_FOREIGN_DEFAULT = ['cloudflare', 'google'];
  const VALID_DNS_CN = new Set(DNS_CN_DEFAULT);
  const VALID_DNS_FOREIGN = new Set(DNS_FOREIGN_DEFAULT);
  function restoreDnsSelection(raw, validSet, defaults) {
    if (!Array.isArray(raw)) return [...defaults];
    const items = [];
    for (const entry of raw) {
      const key = String(entry || '')
        .trim()
        .toLowerCase();
      if (validSet.has(key) && !items.includes(key)) items.push(key);
    }
    return items.length ? items : [...defaults];
  }
  const state = {
    sources: Array.isArray(stored.sources) ? stored.sources : [],
    options: stored.options && typeof stored.options === 'object' ? stored.options : {},
    groupDefaults: stored.groupDefaults && typeof stored.groupDefaults === 'object' ? stored.groupDefaults : {},
    warpProfiles: Array.isArray(stored.warpProfiles) ? stored.warpProfiles : [],
    target: typeof stored.target === 'string' && stored.target ? stored.target : 'singbox-json',
    dnsCn: restoreDnsSelection(stored.dnsCn, VALID_DNS_CN, DNS_CN_DEFAULT),
    dnsForeign: restoreDnsSelection(stored.dnsForeign, VALID_DNS_FOREIGN, DNS_FOREIGN_DEFAULT),
    mixedPort: stored.mixedPort || '',
    automationPort: stored.automationPort || '',
    cdn: stored.cdn || 'raw',
    customNodes: stored.customNodes || '',
    skipUnsupportedNodes: stored.skipUnsupportedNodes !== undefined ? Boolean(stored.skipUnsupportedNodes) : true,
  };
  let schema;
  let lastExport = null;
  let localWarpDevices = [];
  try {
    const rawLast = localStorage.getItem(LAST);
    if (rawLast) {
      const parsed = JSON.parse(rawLast);
      if (parsed && typeof parsed.text === 'string' && parsed.filename) {
        lastExport = parsed;
      }
    }
  } catch {
    /* browser storage may be unavailable */
  }

  function save() {
    try {
      localStorage.setItem(STORE, JSON.stringify(state));
      return true;
    } catch {
      $('#footer-status').textContent = '浏览器无法保存设置，请检查隐私或存储权限';
      return false;
    }
  }
  function optionValue(option) {
    return Object.hasOwn(state.options, option.name) ? state.options[option.name] : option.value;
  }
  function isWarpEnabled() {
    if (!schema) return Boolean(state.options['Cloudflare WARP']);
    const opt = schema.options.find((item) => item.name === 'Cloudflare WARP');
    return opt ? optionValue(opt) : false;
  }
  function setPage(name) {
    document.querySelectorAll('.page').forEach((page) => {
      page.hidden = page.id !== `page-${name}`;
    });
    document
      .querySelectorAll('[data-page]')
      .forEach((item) => item.classList.toggle('active', item.dataset.page === name));
    const active = document.querySelector(`[data-page="${name}"]`);
    $('#breadcrumb').textContent = active ? active.dataset.title || active.textContent.trim() : '工作台';
    window.scrollTo(0, 0);
  }
  document
    .querySelectorAll('[data-page]')
    .forEach((item) => item.addEventListener('click', () => setPage(item.dataset.page)));

  function makeToggle(checked, onChange, disabled = false) {
    const label = node('label', 'toggle');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = checked;
    input.disabled = disabled;
    const text = node('span', '', checked ? '已开启' : '已关闭');
    input.addEventListener('change', () => {
      text.textContent = input.checked ? '已开启' : '已关闭';
      onChange(input.checked);
    });
    label.append(input, text);
    return label;
  }
  function makeField(labelText, control) {
    const label = node('label', '', labelText);
    label.append(control);
    return label;
  }
  function makeInput(type, value, placeholder) {
    const input = document.createElement('input');
    input.type = type;
    input.value = value || '';
    input.placeholder = placeholder || '';
    return input;
  }
  function makeSelect(choices, value) {
    const select = document.createElement('select');
    choices.forEach(([key, label]) => {
      const option = document.createElement('option');
      option.value = key;
      option.textContent = label;
      select.append(option);
    });
    select.value = value;
    return select;
  }
  function newSource() {
    return { id: crypto.randomUUID(), label: `订阅 ${state.sources.length + 1}`, kind: 'url', url: '', enabled: true };
  }
  if (!state.sources.length) state.sources.push(newSource());

  function renderSources() {
    const list = $('#source-list');
    list.replaceChildren();
    state.sources.forEach((source, index) => {
      const card = node('article', 'source-card');
      const top = node('div', 'source-top');
      const info = node('div');
      info.append(
        node('h2', '', source.label || `订阅 ${index + 1}`),
        node('p', '', `来源 ${index + 1} · ${source.kind === 'file' ? '本地文件' : '订阅链接'}`),
      );
      const actions = node('div', 'source-actions');
      actions.append(
        makeToggle(source.enabled !== false, (value) => {
          source.enabled = value;
          save();
        }),
      );
      const remove = node('button', 'text-button', '移除');
      remove.type = 'button';
      remove.addEventListener('click', () => {
        files.delete(source.id);
        state.sources.splice(index, 1);
        save();
        renderSources();
      });
      actions.append(remove);
      top.append(info, actions);
      card.append(top);
      const grid = node('div', 'field-grid');
      const name = makeInput('text', source.label, '例如：机场 A');
      name.maxLength = 80;
      name.addEventListener('input', () => {
        source.label = name.value;
        info.querySelector('h2').textContent = name.value || `订阅 ${index + 1}`;
        save();
      });
      const kind = makeSelect(
        [
          ['url', '订阅链接'],
          ['file', '本地 YAML 文件'],
        ],
        source.kind || 'url',
      );
      kind.addEventListener('change', () => {
        source.kind = kind.value;
        save();
        renderSources();
      });
      grid.append(makeField('来源名称', name), makeField('获取方式', kind));
      if (source.kind === 'file') {
        const file = document.createElement('input');
        file.type = 'file';
        file.accept = '.yaml,.yml,.json,text/yaml,text/plain,application/json';
        const hint = node('p', 'hint-line wide', '');
        const updateHint = () => {
          hint.textContent = files.has(source.id)
            ? `已选择：${files.get(source.id).name}（重新打开页面后需重新选择）`
            : '';
          hint.hidden = !hint.textContent;
        };
        updateHint();
        file.addEventListener('change', () => {
          if (file.files[0]) files.set(source.id, file.files[0]);
          updateHint();
        });
        const field = makeField('选择订阅文件', file);
        field.classList.add('wide');
        grid.append(field, hint);
      } else {
        const url = makeInput('password', source.url, 'https://…');
        url.autocomplete = 'off';
        url.spellcheck = false;
        url.addEventListener('input', () => {
          source.url = url.value;
          save();
        });
        const toggleSecret = node('button', 'button secondary url-toggle', '显示');
        toggleSecret.type = 'button';
        toggleSecret.addEventListener('click', () => {
          const showing = url.type === 'text';
          url.type = showing ? 'password' : 'text';
          toggleSecret.textContent = showing ? '显示' : '隐藏';
        });
        const wrap = node('div', 'url-input-wrap');
        wrap.append(url, toggleSecret);
        const field = makeField('订阅地址', wrap);
        field.classList.add('wide');
        grid.append(field);
      }
      card.append(grid);
      list.append(card);
    });
  }
  $('#add-source').addEventListener('click', () => {
    state.sources.push(newSource());
    save();
    renderSources();
  });

  function getWarpPoolSummary() {
    const enabled = isWarpEnabled();
    const regionMap = new Map((schema?.regions || []).map((r) => [r.name, r]));
    const allWarpNames = [];
    const strictWarpNames = [];
    const issues = [];
    const seenKeys = new Set();
    const seenRelays = new Set();
    const seenNames = new Set();

    if (enabled && !state.warpProfiles.length) {
      issues.push('已开启 Cloudflare WARP，请点击右上角「＋ 添加地区 WARP」添加至少一个地区独立凭证。');
    }

    for (const profile of state.warpProfiles) {
      const relay = String(profile.relay || '').trim();
      const regionInfo = regionMap.get(relay);
      const exitName = String(profile.name || '').trim() || (relay ? `${relay} WARP` : '未命名 WARP');
      if (!regionInfo) {
        issues.push(`「${exitName}」未选择有效前置地区。`);
      } else {
        if (seenRelays.has(relay)) issues.push(`地区「${relay}」存在重复配置，每个地区仅允许一个独立 WARP 出口。`);
        seenRelays.add(relay);
      }
      if (seenNames.has(exitName)) issues.push(`WARP 出口名称「${exitName}」重复。`);
      seenNames.add(exitName);

      const priv = String(profile.privateKey || '').trim();
      if (!priv) {
        issues.push(`「${exitName}」缺少 Private Key。`);
      } else {
        if (seenKeys.has(priv)) issues.push(`「${exitName}」与其他地区复用了同一个 Private Key，必须使用独立密钥。`);
        seenKeys.add(priv);
      }
      if (!String(profile.ip || '').trim()) {
        issues.push(`「${exitName}」缺少分配的 IPv4 地址。`);
      }

      if (enabled && regionInfo) {
        allWarpNames.push(exitName);
        if (regionInfo.strictEligible) strictWarpNames.push(exitName);
      }
    }

    return { enabled, allWarpNames, strictWarpNames, issues };
  }

  function updateWarpValidationBanner() {
    const box = $('#warp-validation');
    if (!box) return;
    const { enabled, issues } = getWarpPoolSummary();
    if (!enabled && !issues.length) {
      box.hidden = true;
      box.replaceChildren();
      return;
    }
    if (!issues.length) {
      box.hidden = true;
      box.replaceChildren();
      return;
    }
    box.hidden = false;
    box.replaceChildren(...issues.map((msg) => node('div', '', msg)));
  }

  function newWarpProfile() {
    const regions = schema?.regions || [];
    const used = new Set(state.warpProfiles.map((p) => p.relay));
    const nextRegion =
      regions.find((r) => r.strictEligible && !used.has(r.name))?.name ||
      regions.find((r) => !used.has(r.name))?.name ||
      regions[0]?.name ||
      '🇺🇸 United States';
    const defaults = schema?.warpDefaults || {};
    return {
      id: crypto.randomUUID(),
      relay: nextRegion,
      name: '',
      privateKey: '',
      publicKey: defaults.publicKey || 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=',
      ip: '',
      ipv6: '',
      reserved: '',
      server: defaults.server || '162.159.192.1',
      port: String(defaults.port || 2408),
      mtu: String(defaults.mtu || 1280),
    };
  }

  function renderWarpProfiles() {
    const list = $('#warp-list');
    const toggle = $('#warp-enabled');
    const toggleText = $('#warp-enabled-text');
    const enabled = isWarpEnabled();
    toggle.checked = enabled;
    toggleText.textContent = enabled ? '已开启' : '已关闭';

    list.replaceChildren();
    const regions = schema?.regions || [];
    const regionMap = new Map(regions.map((r) => [r.name, r]));

    state.warpProfiles.forEach((profile, index) => {
      const card = node('article', 'source-card');
      const top = node('div', 'source-top');
      const info = node('div');
      const title = node('h2');
      const badge = node('span', 'warp-badge');
      const updateHeader = () => {
        const displayName = String(profile.name || '').trim() || `${profile.relay} WARP`;
        const strictOk = regionMap.get(profile.relay)?.strictEligible;
        title.textContent = displayName;
        badge.textContent = strictOk ? '严格组可用' : '仅常规组';
        badge.className = strictOk ? 'warp-badge' : 'warp-badge restricted';
        title.append(badge);
      };
      updateHeader();
      info.append(title, node('p', '', `出口 ${index + 1} · 前置中转：${profile.relay}`));

      const actions = node('div', 'source-actions');
      const remove = node('button', 'text-button', '移除');
      remove.type = 'button';
      remove.addEventListener('click', () => {
        state.warpProfiles.splice(index, 1);
        save();
        renderWarpProfiles();
        renderOptions();
      });
      actions.append(remove);
      top.append(info, actions);
      card.append(top);

      const grid = node('div', 'field-grid');
      const relaySelect = makeSelect(
        regions.map((r) => [r.name, r.strictEligible ? r.name : `${r.name}（仅常规组）`]),
        profile.relay,
      );
      relaySelect.addEventListener('change', () => {
        profile.relay = relaySelect.value;
        info.querySelector('p').textContent = `出口 ${index + 1} · 前置中转：${profile.relay}`;
        nameInput.placeholder = `${profile.relay} WARP`;
        updateHeader();
        save();
        updateWarpValidationBanner();
        renderOptions();
      });

      const nameInput = makeInput('text', profile.name, `${profile.relay} WARP`);
      nameInput.addEventListener('input', () => {
        profile.name = nameInput.value;
        updateHeader();
        save();
        updateWarpValidationBanner();
        renderOptions();
      });

      const privInput = makeInput('password', profile.privateKey, '32 字节 Base64 私钥');
      privInput.autocomplete = 'off';
      privInput.spellcheck = false;
      privInput.addEventListener('input', () => {
        profile.privateKey = privInput.value;
        save();
        updateWarpValidationBanner();
      });
      const togglePriv = node('button', 'button secondary url-toggle', '显示');
      togglePriv.type = 'button';
      togglePriv.addEventListener('click', () => {
        const showing = privInput.type === 'text';
        privInput.type = showing ? 'password' : 'text';
        togglePriv.textContent = showing ? '显示' : '隐藏';
      });
      const privWrap = node('div', 'url-input-wrap');
      privWrap.append(privInput, togglePriv);
      const privField = makeField('Private Key（各地区必须独立）', privWrap);
      privField.classList.add('wide');

      const ipInput = makeInput('text', profile.ip, '172.16.0.2');
      ipInput.addEventListener('input', () => {
        profile.ip = ipInput.value;
        save();
        updateWarpValidationBanner();
      });
      const ipv6Input = makeInput('text', profile.ipv6, '2606:4700:110::…（可选）');
      ipv6Input.addEventListener('input', () => {
        profile.ipv6 = ipv6Input.value;
        save();
      });
      const reservedInput = makeInput('text', profile.reserved, '[0, 0, 0] 或 4 位 Base64（可选）');
      reservedInput.addEventListener('input', () => {
        profile.reserved = reservedInput.value;
        save();
      });
      const serverInput = makeInput('text', profile.server, '162.159.192.1');
      serverInput.addEventListener('input', () => {
        profile.server = serverInput.value;
        save();
      });
      const portInput = makeInput('number', profile.port, '2408');
      portInput.min = '1';
      portInput.max = '65535';
      portInput.addEventListener('input', () => {
        profile.port = portInput.value;
        save();
      });
      const mtuInput = makeInput('number', profile.mtu, '1280');
      mtuInput.min = '576';
      mtuInput.max = '1500';
      mtuInput.addEventListener('input', () => {
        profile.mtu = mtuInput.value;
        save();
      });
      const pubInput = makeInput('text', profile.publicKey, 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=');
      pubInput.spellcheck = false;
      pubInput.addEventListener('input', () => {
        profile.publicKey = pubInput.value;
        save();
      });
      const pubField = makeField('Public Key', pubInput);
      pubField.classList.add('wide');

      grid.append(
        makeField('前置地区组', relaySelect),
        makeField('出口名称（留空自动命名）', nameInput),
        privField,
        makeField('IPv4 地址', ipInput),
        makeField('IPv6 地址（可选）', ipv6Input),
        makeField('Reserved（可选）', reservedInput),
        makeField('Endpoint 地址', serverInput),
        makeField('Endpoint 端口', portInput),
        makeField('MTU', mtuInput),
        pubField,
      );
      card.append(grid);

      const wgcfBox = node('details', 'wgcf-import');
      wgcfBox.append(node('summary', '', '快捷导入 wgcf-profile.conf（本机离线解析）'));
      const wgcfBody = node('div', 'wgcf-import-body');
      const wgcfText = document.createElement('textarea');
      wgcfText.rows = 4;
      wgcfText.spellcheck = false;
      wgcfText.placeholder =
        '[Interface]\nPrivateKey = ...\nAddress = 172.16.0.2/32, 2606:4700:110::.../128\n...\n[Peer]\nPublicKey = ...\nEndpoint = engage.cloudflareclient.com:2408';
      const wgcfActions = node('div', 'wgcf-import-actions');
      const parseBtn = node('button', 'button secondary', '解析并填充');
      parseBtn.type = 'button';
      const parseHint = node('span', 'dns-hint', '');
      parseBtn.addEventListener('click', async () => {
        parseBtn.disabled = true;
        parseHint.textContent = '解析中…';
        try {
          const response = await fetch('/api/parse-wgcf', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-myproxy-request': '1' },
            body: JSON.stringify({ text: wgcfText.value }),
          });
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || '解析失败');
          const p = data.profile;
          profile.privateKey = p.privateKey || '';
          profile.publicKey = p.publicKey || '';
          profile.ip = p.ip || '';
          profile.ipv6 = p.ipv6 || '';
          profile.server = p.server || '162.159.192.1';
          profile.port = String(p.port || 2408);
          profile.mtu = String(p.mtu || 1280);
          profile.reserved = Array.isArray(p.reserved) ? JSON.stringify(p.reserved) : '';
          privInput.value = profile.privateKey;
          pubInput.value = profile.publicKey;
          ipInput.value = profile.ip;
          ipv6Input.value = profile.ipv6;
          serverInput.value = profile.server;
          portInput.value = profile.port;
          mtuInput.value = profile.mtu;
          reservedInput.value = profile.reserved;
          save();
          updateWarpValidationBanner();
          parseHint.textContent = '已导入配置字段（私钥仅保存在本机浏览器）。';
        } catch (error) {
          parseHint.textContent = error.message || '解析失败';
        } finally {
          parseBtn.disabled = false;
        }
      });
      wgcfActions.append(parseBtn, parseHint);
      wgcfBody.append(wgcfText, wgcfActions);
      wgcfBox.append(wgcfBody);
      card.append(wgcfBox);

      list.append(card);
    });
    updateWarpValidationBanner();
  }

  $('#warp-enabled').addEventListener('change', (event) => {
    const checked = event.target.checked;
    state.options['Cloudflare WARP'] = checked;
    $('#warp-enabled-text').textContent = checked ? '已开启' : '已关闭';
    save();
    updateWarpValidationBanner();
    renderOptions();
  });

  function detectPreferredWarpDeviceId(devices) {
    if (!devices.length) return '';
    const ua = String(navigator.userAgent || '');
    const platform = String(navigator.platform || '');
    const candidates = [];
    if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) {
      candidates.push('ipad');
    } else if (/iPhone|iPod/i.test(ua)) {
      candidates.push('ios', 'iphone');
    } else if (/Win/i.test(platform) || /Windows/i.test(ua)) {
      candidates.push('windows', 'win');
    } else if (/Mac/i.test(platform) || /Macintosh/i.test(ua)) {
      candidates.push('mac', 'macos');
    }
    for (const id of candidates) {
      const match = devices.find((d) => d.id.toLowerCase() === id);
      if (match) return match.id;
    }
    return devices[0].id;
  }

  function applyLocalWarpDevice(device, { auto = false } = {}) {
    if (!device || !Array.isArray(device.profiles) || !device.profiles.length) return;
    state.warpProfiles = device.profiles.map((item) => ({
      id: crypto.randomUUID(),
      relay: item.relay,
      name: '',
      privateKey: item.privateKey || '',
      publicKey: item.publicKey || 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=',
      ip: item.ip || '',
      ipv6: item.ipv6 || '',
      reserved: item.reserved || '',
      server: item.server || '162.159.192.1',
      port: String(item.port || 2408),
      mtu: String(item.mtu || 1280),
    }));
    state.options['Cloudflare WARP'] = true;
    save();
    renderWarpProfiles();
    renderOptions();
    $('#warp-local-status').textContent = auto
      ? `已自动检索 .local/warp/${device.id}/ 并填入 ${device.profiles.length} 个地区配置（已自动开启 Cloudflare WARP）。`
      : `已载入 .local/warp/${device.id}/ 的 ${device.profiles.length} 个地区配置。`;
  }

  async function scanLocalWarp({ autoFill = false, manual = false } = {}) {
    const panel = $('#warp-local-panel');
    const select = $('#warp-local-device');
    const status = $('#warp-local-status');
    try {
      const response = await fetch('/api/local-warp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-myproxy-request': '1' },
        body: '{}',
      });
      if (!response.ok) return;
      const data = await response.json();
      localWarpDevices = Array.isArray(data.devices) ? data.devices : [];
      select.replaceChildren();
      if (!localWarpDevices.length) {
        panel.hidden = !manual;
        if (manual) status.textContent = '未在 .local/warp/ 中发现可用的 wgcf-profile.conf 或 settings.yaml。';
        return;
      }
      panel.hidden = false;
      for (const dev of localWarpDevices) {
        select.append(node('option', '', `${dev.label} (${dev.profiles.length} 个地区)`));
        select.lastChild.value = dev.id;
      }
      const preferredId = detectPreferredWarpDeviceId(localWarpDevices);
      if (preferredId) select.value = preferredId;
      if (autoFill && !state.warpProfiles.length) {
        const chosen = localWarpDevices.find((d) => d.id === select.value) || localWarpDevices[0];
        applyLocalWarpDevice(chosen, { auto: true });
      } else {
        status.textContent = `发现 ${localWarpDevices.length} 组本地设备配置，可直接切换载入。`;
      }
    } catch {
      if (manual) {
        panel.hidden = false;
        status.textContent = '扫描本地 WARP 目录失败。';
      }
    }
  }

  $('#warp-local-apply').addEventListener('click', () => {
    const chosen = localWarpDevices.find((d) => d.id === $('#warp-local-device').value);
    if (chosen) applyLocalWarpDevice(chosen, { auto: false });
  });

  $('#warp-local-rescan').addEventListener('click', () => {
    scanLocalWarp({ autoFill: false, manual: true });
  });

  $('#add-warp').addEventListener('click', () => {
    if (!schema) return;
    state.warpProfiles.push(newWarpProfile());
    save();
    renderWarpProfiles();
    renderOptions();
  });

  function dynamicGroupChoices(group, warpSummary) {
    if (group.automationOnly) {
      const relayChoices = state.options['Chain Proxy'] ? ['Proxy-Auto'] : [];
      const warpChoices = warpSummary.enabled ? warpSummary.strictWarpNames : [];
      return [...group.choices, ...relayChoices, ...warpChoices];
    }
    const chainChoices = state.options['Chain Proxy'] ? ['Chain Exit', 'Proxy-Auto'] : [];
    if (group.siriOnly) return [...group.choices, ...chainChoices];
    if (!warpSummary.enabled) return [...group.choices, ...chainChoices];
    if (group.strictWarp) {
      return [...group.choices, ...chainChoices, ...warpSummary.strictWarpNames];
    }
    const poolChoices = warpSummary.allWarpNames.length ? ['Cloudflare WARP', ...warpSummary.allWarpNames] : [];
    return [...group.choices, ...chainChoices, ...poolChoices];
  }

  function syncAutomationPortInput() {
    const input = $('#automation-port');
    if (!input || !schema) return;
    const opt = schema.options.find((item) => item.name === 'Automation Isolation');
    const enabled = opt ? optionValue(opt) : Boolean(state.options['Automation Isolation']);
    input.disabled = !enabled;
  }

  function syncCustomNodesPanel() {
    const panel = $('#custom-nodes-panel');
    if (!panel) return;
    panel.hidden = !Boolean(state.options['Chain Proxy']);
  }

  function renderOptions() {
    if (!schema) return;
    const groups = new Map(schema.groups.map((group) => [group.option, group]));
    const warpSummary = getWarpPoolSummary();
    const serviceList = $('#service-list');
    const networkList = $('#network-options');
    const nodeList = $('#node-options');
    serviceList.replaceChildren();
    networkList.replaceChildren();
    nodeList.replaceChildren();
    for (const option of schema.options) {
      if (option.name === 'Cloudflare WARP') continue;
      const group = groups.get(option.name);
      if (group) {
        const card = node('article', 'service-card');
        const top = node('div', 'service-top');
        const label = node('div');
        label.append(node('h2', '', group.name));
        top.append(label);
        const choices = dynamicGroupChoices(group, warpSummary);
        if (Object.hasOwn(state.groupDefaults, group.name) && !choices.includes(state.groupDefaults[group.name])) {
          delete state.groupDefaults[group.name];
          save();
        }
        const select = makeSelect(
          choices.map((choice) => [choice, choice]),
          state.groupDefaults[group.name] || group.first,
        );
        select.disabled = !optionValue(option);
        top.append(
          makeToggle(optionValue(option), (value) => {
            state.options[option.name] = value;
            select.disabled = !value;
            save();
            if (option.name === 'Automation Isolation') syncAutomationPortInput();
          }),
        );
        card.append(top, node('p', '', option.description));
        select.addEventListener('change', () => {
          if (select.value === group.first) delete state.groupDefaults[group.name];
          else state.groupDefaults[group.name] = select.value;
          save();
        });
        card.append(makeField('默认出口', select));
        serviceList.append(card);
        continue;
      }
      const row = node('div', 'option-row');
      const text = node('div');
      text.append(node('strong', '', option.name));
      const desc =
        option.name === 'Hide Manual Region Groups'
          ? `${option.description}（仅 Mihomo、Concord 与 Stash 生效；sing-box 客户端暂无对应隐藏组能力）`
          : option.description;
      text.append(node('p', '', desc));
      row.append(
        text,
        makeToggle(optionValue(option), (value) => {
          state.options[option.name] = value;
          save();
          if (option.name === 'Chain Proxy') {
            syncCustomNodesPanel();
            renderOptions();
          }
        }),
      );
      (networkNames.has(option.name) ? networkList : nodeList).append(row);
    }
    syncCustomNodesPanel();
    syncAutomationPortInput();
  }
  document.querySelector('[data-reset-defaults]').addEventListener('click', () => {
    if (!schema) return;
    state.groupDefaults = {};
    schema.groups.forEach((group) => {
      delete state.options[group.option];
    });
    save();
    renderOptions();
  });
  function bindDnsGroup(id, key) {
    const checkboxes = [...document.querySelectorAll(`#${id} input[type="checkbox"]`)];
    const sync = () => {
      const selected = new Set(state[key]);
      checkboxes.forEach((box) => {
        box.checked = selected.has(box.value);
      });
      const checkedCount = checkboxes.filter((box) => box.checked).length;
      checkboxes.forEach((box) => {
        box.disabled = box.checked && checkedCount <= 1;
      });
    };
    sync();
    checkboxes.forEach((box) => {
      box.addEventListener('change', () => {
        const next = checkboxes.filter((item) => item.checked).map((item) => item.value);
        if (!next.length) {
          sync();
          return;
        }
        state[key] = next;
        sync();
        save();
      });
    });
  }
  bindDnsGroup('dns-cn', 'dnsCn');
  bindDnsGroup('dns-foreign', 'dnsForeign');
  const skipUnsupportedInput = $('#skip-unsupported');
  const skipUnsupportedText = $('#skip-unsupported-text');
  const syncSkipUnsupported = () => {
    skipUnsupportedInput.checked = state.skipUnsupportedNodes;
    skipUnsupportedText.textContent = state.skipUnsupportedNodes ? '已开启' : '已关闭';
  };
  syncSkipUnsupported();
  skipUnsupportedInput.addEventListener('change', () => {
    state.skipUnsupportedNodes = skipUnsupportedInput.checked;
    syncSkipUnsupported();
    save();
  });
  for (const [id, key] of [
    ['mixed-port', 'mixedPort'],
    ['automation-port', 'automationPort'],
    ['cdn', 'cdn'],
    ['custom-nodes', 'customNodes'],
  ]) {
    const input = $(`#${id}`);
    input.value = state[key];
    const update = () => {
      state[key] = input.value;
      save();
    };
    input.addEventListener('input', update);
    input.addEventListener('change', update);
  }

  const targetSelect = $('#export-target');
  const targetHint = $('#export-target-hint');
  function updateTargetHint() {
    const spec = schema?.targets?.find((item) => item.id === state.target);
    if (!spec) {
      targetHint.textContent = '';
      return;
    }
    const notes = [`导出文件名：${spec.filename}`];
    if (spec.requiresSources) notes.push('需启用至少 1 个订阅来源');
    else if (spec.allowsUrlSources) notes.push('可直接导出，若已填写 HTTPS 订阅链接将写入 proxy-providers');
    else notes.push('无需订阅内容，可直接生成导出');
    targetHint.textContent = notes.join(' · ');
  }
  targetSelect.value = state.target;
  targetSelect.addEventListener('change', () => {
    state.target = targetSelect.value;
    save();
    updateTargetHint();
  });

  function downloadFile(text, filename = 'sing-box-config.json', mimeType = 'application/json') {
    const url = URL.createObjectURL(new Blob([text], { type: mimeType }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function showIssues(issues, tone = 'error') {
    const target = $('#diagnostics');
    target.replaceChildren();
    const className = tone === 'warning' ? 'diagnostic warning' : 'diagnostic';
    for (const issue of issues || []) {
      if (issue.node == null) {
        target.append(node('div', className, `${issue.source}：${issue.reason}`));
        continue;
      }
      const box = node('details', className);
      const summary = node('summary', '', `${issue.source}：${issue.reason}（查看节点详情）`);
      const pre = node('pre', '', JSON.stringify(issue.node, null, 2));
      box.append(summary, pre);
      target.append(box);
    }
  }
  function parseReservedClient(raw) {
    const text = String(raw ?? '').trim();
    if (!text) return undefined;
    const stripped = text.startsWith('[') && text.endsWith(']') ? text.slice(1, -1) : text;
    if (stripped.includes(',')) {
      const nums = stripped.split(',').map((s) => Number(s.trim()));
      if (nums.length !== 3 || nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
        throw new Error(`WARP Reserved 格式无效：${text}`);
      }
      return nums;
    }
    return text;
  }
  function buildWarpPayload() {
    if (!isWarpEnabled()) return [];
    if (!state.warpProfiles.length) {
      throw new Error('已开启 Cloudflare WARP，请在 Cloudflare WARP 页面至少添加一个地区独立凭证');
    }
    return state.warpProfiles.map((profile) => ({
      relay: profile.relay,
      ...(String(profile.name || '').trim() ? { name: String(profile.name).trim() } : {}),
      'private-key': String(profile.privateKey || '').trim(),
      'public-key': String(profile.publicKey || '').trim(),
      ip: String(profile.ip || '').trim(),
      ...(String(profile.ipv6 || '').trim() ? { ipv6: String(profile.ipv6).trim() } : {}),
      server: String(profile.server || '').trim(),
      ...(String(profile.port || '').trim() ? { port: Number(profile.port) } : {}),
      ...(String(profile.mtu || '').trim() ? { mtu: Number(profile.mtu) } : {}),
      ...(parseReservedClient(profile.reserved) !== undefined
        ? { reserved: parseReservedClient(profile.reserved) }
        : {}),
    }));
  }

  async function generate() {
    const status = $('#export-status');
    setPage('export');
    showIssues([]);
    document.querySelectorAll('[data-generate]').forEach((button) => {
      button.disabled = true;
    });
    status.className = 'result';
    status.textContent = '正在校验并生成配置…';
    try {
      const targetSpec = schema?.targets?.find((item) => item.id === state.target);
      const selected = state.sources.filter((source) => source.enabled !== false);
      const sources = [];
      if (targetSpec?.requiresSources) {
        if (!selected.length) throw new Error('当前导出格式请至少启用一个订阅');
        for (const source of selected) {
          if (!source.label?.trim()) throw new Error('请为每个订阅填写来源名称');
          if (source.kind === 'file') {
            const file = files.get(source.id);
            if (!file) throw new Error(`请重新选择「${source.label}」的订阅文件`);
            if (file.size > 10 * 1024 * 1024) throw new Error(`「${source.label}」的订阅文件超过 10 MB 上限`);
            sources.push({ id: source.id, label: source.label, kind: 'file', content: await file.text() });
          } else {
            if (!source.url?.trim()) throw new Error(`请填写「${source.label}」的订阅地址`);
            sources.push({ id: source.id, label: source.label, kind: 'url', url: source.url.trim() });
          }
        }
      } else if (state.target === 'mihomo-provider') {
        for (const source of selected) {
          if (source.kind === 'url' && source.url?.trim()) {
            sources.push({
              id: source.id,
              label: source.label?.trim() || 'Subscription',
              kind: 'url',
              url: source.url.trim(),
            });
          }
        }
      }

      let customProxies = [];
      if (state.customNodes.trim()) {
        try {
          customProxies = JSON.parse(state.customNodes);
        } catch {
          throw new Error('自定义节点必须是有效的 JSON 数组');
        }
      }
      if (!Array.isArray(customProxies)) throw new Error('自定义节点必须是 JSON 数组');

      const warpProfiles = buildWarpPayload();

      const rawMixed = String(state.mixedPort ?? '').trim();
      let mixedPort = null;
      if (rawMixed !== '') {
        const portNum = Number(rawMixed);
        if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
          throw new Error('本地混合端口必须是 1 至 65535 的整数');
        }
        mixedPort = portNum;
      }

      const rawAutomation = String(state.automationPort ?? '').trim();
      let automationPort = null;
      if (rawAutomation !== '') {
        const portNum = Number(rawAutomation);
        if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
          throw new Error('自动化隔离端口必须是 1 至 65535 的整数');
        }
        if (portNum === 1053) {
          throw new Error('自动化隔离端口不能与内置 DNS 端口 1053 冲突');
        }
        if (mixedPort != null && portNum === mixedPort) {
          throw new Error(`自动化隔离端口不能与本地混合端口（${mixedPort}）冲突`);
        }
        automationPort = portNum;
      }

      const enabledGroupDefaults = {};
      if (schema) {
        for (const group of schema.groups) {
          const opt = schema.options.find((item) => item.name === group.option);
          if (opt && optionValue(opt) && state.groupDefaults[group.name]) {
            enabledGroupDefaults[group.name] = state.groupDefaults[group.name];
          }
        }
      }

      const response = await fetch('/api/generate', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-myproxy-request': '1' },
        body: JSON.stringify({
          target: state.target,
          sources,
          options: state.options,
          groupDefaults: enabledGroupDefaults,
          dnsCn: state.dnsCn,
          dnsForeign: state.dnsForeign,
          mixedPort,
          automationPort,
          cdn: state.cdn === 'cdn',
          customProxies,
          warpProfiles,
          skipUnsupportedNodes: state.skipUnsupportedNodes,
        }),
      });
      let result;
      try {
        result = await response.json();
      } catch {
        throw new Error('本地工作台返回异常响应，请检查终端窗口');
      }
      if (!response.ok) {
        showIssues(result.issues, 'error');
        throw new Error(result.error || '生成失败');
      }

      const exportEntry = {
        filename: result.filename || targetSpec?.filename || 'config.txt',
        mimeType: result.mimeType || targetSpec?.mimeType || 'text/plain',
        text: result.text,
      };
      lastExport = exportEntry;
      let persisted = true;
      try {
        localStorage.setItem(LAST, JSON.stringify(exportEntry));
      } catch {
        persisted = false;
      }
      $('#download-last').disabled = false;
      const skipped = result.skipped || [];
      if (skipped.length) showIssues(skipped, 'warning');
      const fallbacks = (result.warnings || []).map(
        (warning) => `${warning.group}：${warning.requested} → ${warning.selected || '保护规则'}`,
      );
      const parts = [];
      if (skipped.length) parts.push(`已跳过 ${skipped.length} 个不兼容节点（详见下方列表）`);
      if (fallbacks.length) parts.push(`默认出口回退：${fallbacks.join('；')}`);
      status.className = parts.length ? 'result warning' : 'result';
      status.textContent = parts.length
        ? `配置已生成（${exportEntry.filename}）。${parts.join('；')}。`
        : `配置检查通过，已准备下载（${exportEntry.filename}）。`;
      if (!persisted) status.textContent += ' 浏览器无法保存上次结果，请保留下载的文件。';
      $('#footer-status').textContent = skipped.length
        ? `最近一次生成成功（已跳过 ${skipped.length} 个节点）`
        : `最近一次生成成功：${exportEntry.filename}`;
      downloadFile(exportEntry.text, exportEntry.filename, exportEntry.mimeType);
    } catch (error) {
      status.className = 'result error';
      status.textContent = `${error.message}。上一次有效配置未更改。`;
      $('#footer-status').textContent = '本次生成未完成';
    } finally {
      document.querySelectorAll('[data-generate]').forEach((button) => {
        button.disabled = false;
      });
    }
  }
  document.querySelectorAll('[data-generate]').forEach((button) => button.addEventListener('click', generate));
  $('#download-last').disabled = !lastExport;
  $('#download-last').addEventListener('click', () => {
    if (lastExport) downloadFile(lastExport.text, lastExport.filename, lastExport.mimeType);
  });
  renderSources();
  fetch('/api/schema')
    .then((response) => {
      if (!response.ok) throw new Error('无法读取项目设置');
      return response.json();
    })
    .then((value) => {
      schema = value;
      if (!schema.targets.some((t) => t.id === state.target)) {
        state.target = 'singbox-json';
        targetSelect.value = state.target;
        save();
      }
      updateTargetHint();
      renderWarpProfiles();
      renderOptions();
      scanLocalWarp({ autoFill: false });
      $('#footer-status').textContent = '设置已就绪，选择导出格式后手动生成配置';
    })
    .catch(() => {
      $('#footer-status').textContent = '无法读取项目设置，请重新启动本地工作台';
      document.querySelectorAll('[data-generate]').forEach((button) => {
        button.disabled = true;
      });
    });
})();
