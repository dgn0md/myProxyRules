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
  const DNS_FOREIGN_DEFAULT = ['cloudflare', 'quad9'];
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
    target: typeof stored.target === 'string' && stored.target ? stored.target : 'singbox-json',
    targets: Array.isArray(stored.targets) ? stored.targets : [],
    dnsCn: restoreDnsSelection(stored.dnsCn, VALID_DNS_CN, DNS_CN_DEFAULT),
    dnsForeign: restoreDnsSelection(stored.dnsForeign, VALID_DNS_FOREIGN, DNS_FOREIGN_DEFAULT),
    mixedPort: stored.mixedPort || '',
    cdn: stored.cdn || 'raw',
    customNodes: stored.customNodes || '',
    chainRelayNodes: typeof stored.chainRelayNodes === 'string' ? stored.chainRelayNodes : '',
    skipUnsupportedNodes: stored.skipUnsupportedNodes !== undefined ? Boolean(stored.skipUnsupportedNodes) : true,
  };
  let schema;
  let lastExport = null;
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
  function setPage(name) {
    document.querySelectorAll('.page').forEach((page) => {
      page.hidden = page.id !== `page-${name}`;
    });
    document.querySelectorAll('[data-page]').forEach((item) => {
      const isCurrent = item.dataset.page === name;
      item.classList.toggle('active', isCurrent);
      if (isCurrent) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    });
    const active = document.querySelector(`[data-page="${name}"]`);
    $('#breadcrumb').textContent = active ? active.dataset.title || active.textContent.trim() : '工作台';
    window.scrollTo(0, 0);
  }
  document
    .querySelectorAll('[data-page]')
    .forEach((item) => item.addEventListener('click', () => setPage(item.dataset.page)));

  function makeToggle(checked, onChange, disabled = false, ariaLabel = '', focusKey = '') {
    const label = node('label', 'toggle');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = checked;
    input.disabled = disabled;
    if (ariaLabel) input.setAttribute('aria-label', ariaLabel);
    if (focusKey) input.dataset.focusKey = focusKey;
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
        const clearCacheButton = $('#clear-browser-cache');
        if (clearCacheButton) {
          clearCacheButton.addEventListener('click', () => {
            try {
              localStorage.removeItem(STORE);
              localStorage.removeItem(LAST);
            } catch {
              /* ignore */
            }
            window.location.reload();
          });
        }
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
        const clearCacheButton = $('#clear-browser-cache');
        if (clearCacheButton) {
          clearCacheButton.addEventListener('click', () => {
            try {
              localStorage.removeItem(STORE);
              localStorage.removeItem(LAST);
            } catch {
              /* ignore */
            }
            window.location.reload();
          });
        }
        renderSources();
      });
      grid.append(makeField('来源名称', name), makeField('获取方式', kind));
      if (source.kind === 'file') {
        const file = document.createElement('input');
        file.type = 'file';
        file.accept = '.yaml,.yml,.json,text/yaml,text/plain,application/json';
        const hint = node('p', 'hint-line wide', '');
        const updateHint = () => {
          if (files.has(source.id)) {
            hint.textContent = `已选择：${files.get(source.id).name}（重新打开页面后需重新选择）`;
          } else if (source.file) {
            hint.textContent = `已记录本地预设路径（CLI 导出可直接读取；网页端生成需重新选择文件）`;
          } else {
            hint.textContent = '';
          }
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
    const clearCacheButton = $('#clear-browser-cache');
    if (clearCacheButton) {
      clearCacheButton.addEventListener('click', () => {
        try {
          localStorage.removeItem(STORE);
          localStorage.removeItem(LAST);
        } catch {
          /* ignore */
        }
        window.location.reload();
      });
    }
    renderSources();
  });

  function parseCustomNodesList() {
    const raw = String(state.customNodes || '').trim();
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function hasCustomNodes() {
    return parseCustomNodesList().length > 0;
  }

  function pruneUnknownOptions() {
    if (!schema) return;
    const valid = new Set(schema.options.map((item) => item.name));
    let changed = false;
    for (const key of Object.keys(state.options)) {
      if (!valid.has(key)) {
        delete state.options[key];
        changed = true;
      }
    }
    if (changed) save();
  }

  function isValidCustomNodesJson() {
    const trimmed = state.customNodes.trim();
    if (!trimmed) return true;
    try {
      return Array.isArray(JSON.parse(trimmed));
    } catch {
      return false;
    }
  }

  let customExitNames = [];
  let customExitNamesKey = '';
  let customExitNamesReqId = 0;
  let customExitDebounce = null;

  function currentCustomExitKey() {
    if (!state.options['Chain Proxy']) return '';
    const nodes = parseCustomNodesList();
    return nodes.length > 1 ? JSON.stringify(nodes) : '';
  }

  function scheduleRefreshCustomExitNames() {
    if (customExitDebounce) clearTimeout(customExitDebounce);
    customExitDebounce = setTimeout(() => {
      customExitDebounce = null;
      refreshCustomExitNames();
    }, 250);
  }

  async function refreshCustomExitNames() {
    const reqId = ++customExitNamesReqId;
    const key = currentCustomExitKey();
    if (!key) {
      if (customExitNames.length || customExitNamesKey) {
        customExitNames = [];
        customExitNamesKey = '';
        renderOptions();
      }
      return;
    }
    try {
      const response = await fetch('/api/custom-exit-names', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-myproxy-request': '1' },
        body: JSON.stringify({ customProxies: parseCustomNodesList() }),
      });
      if (!response.ok || reqId !== customExitNamesReqId) return;
      const data = await response.json();
      if (reqId !== customExitNamesReqId) return;
      const next = Array.isArray(data?.names) ? data.names : [];
      customExitNames = next;
      customExitNamesKey = key;
      renderOptions();
    } catch {
      /* ignore transient local preview errors */
    }
  }

  function dynamicGroupChoices(group) {
    if (state.options['Chain Proxy']) {
      return [...group.choices, 'Chain Exit', ...customExitNames];
    }
    if (hasCustomNodes()) {
      return [...group.choices, 'Custom Nodes'];
    }
    return [...group.choices];
  }

  function parseChainRelayNodesList(rawText) {
    const trimmed = String(rawText ?? '').trim();
    if (!trimmed) return [];
    let items;
    if (trimmed.startsWith('[')) {
      let parsed;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        throw new Error('自定义 Chain Relay 节点格式无效：JSON 须为字符串数组');
      }
      if (!Array.isArray(parsed) || parsed.some((entry) => typeof entry !== 'string')) {
        throw new Error('自定义 Chain Relay 节点格式无效：JSON 须为字符串数组');
      }
      items = parsed;
    } else {
      items = trimmed
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#'));
    }
    const result = [];
    const seen = new Set();
    for (const entry of items) {
      const name = entry.trim();
      if (name && !seen.has(name)) {
        seen.add(name);
        result.push(name);
      }
    }
    return result;
  }

  function syncCustomNodesPanel() {
    const panel = $('#custom-nodes-panel');
    if (!panel) return;
    panel.hidden = false;
    const title = $('#custom-nodes-title');
    const desc = $('#custom-nodes-desc');
    const chainOn = Boolean(state.options['Chain Proxy']);
    if (title) {
      title.textContent = chainOn ? '自定义落地节点（Chain Exit）' : '自定义节点（Custom Nodes）';
    }
    if (desc) {
      desc.textContent = chainOn
        ? '已开启 Chain Proxy，请填写一个或多个落地节点；所有节点会自动通过 Chain Relay 策略组中转（无需手写 dialer-proxy / detour）。'
        : '当前未开启 Chain Proxy，填写的节点将作为独立 Custom Nodes 组提供给各策略组选择（关闭 Chain Proxy 不会清空已填节点）。';
    }
    const relayPanel = $('#chain-relay-panel');
    if (relayPanel) relayPanel.hidden = !chainOn;
  }

  function renderOptions() {
    if (!schema) return;
    const activeFocusKey = document.activeElement?.dataset?.focusKey || '';
    const groups = new Map(schema.groups.map((group) => [group.option, group]));
    const serviceList = $('#service-list');
    const networkList = $('#network-options');
    const nodeList = $('#node-options');
    serviceList.replaceChildren();
    networkList.replaceChildren();
    nodeList.replaceChildren();
    const canPruneDefaults = isValidCustomNodesJson();
    for (const option of schema.options) {
      const group = groups.get(option.name);
      if (group) {
        const card = node('article', 'service-card');
        const top = node('div', 'service-top');
        const label = node('div');
        label.append(node('h2', '', group.name));
        top.append(label);
        const choices = dynamicGroupChoices(group);
        const expectedExitKey = currentCustomExitKey();
        const customExitsReady = !expectedExitKey || customExitNamesKey === expectedExitKey;
        if (
          canPruneDefaults &&
          customExitsReady &&
          Object.hasOwn(state.groupDefaults, group.name) &&
          !choices.includes(state.groupDefaults[group.name])
        ) {
          delete state.groupDefaults[group.name];
          save();
        }
        const effectiveDefault = state.options['Chain Proxy'] && group.chainDefault ? group.chainDefault : group.first;
        const select = makeSelect(
          choices.map((choice) => [choice, choice]),
          state.groupDefaults[group.name] || effectiveDefault,
        );
        select.dataset.focusKey = `group-select:${group.name}`;
        select.disabled = !optionValue(option);
        top.append(
          makeToggle(
            optionValue(option),
            (value) => {
              state.options[option.name] = value;
              select.disabled = !value;
              save();
            },
            false,
            `启用 ${group.name}`,
            `option:${option.name}`,
          ),
        );
        const desc = group.allowReject
          ? `${option.description}（选 REJECT 时：Mihomo/Concord/Stash 设为组内默认；sing-box 1.14+ 转为路由拒绝与 DNS NXDOMAIN）`
          : option.description;
        card.append(top, node('p', '', desc));
        select.addEventListener('change', () => {
          if (select.value === effectiveDefault) delete state.groupDefaults[group.name];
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
        makeToggle(
          optionValue(option),
          (value) => {
            state.options[option.name] = value;
            save();
            if (option.name === 'Chain Proxy') {
              syncCustomNodesPanel();
              refreshCustomExitNames();
              renderOptions();
            }
          },
          false,
          `启用 ${option.name}`,
          `option:${option.name}`,
        ),
      );
      (networkNames.has(option.name) ? networkList : nodeList).append(row);
    }
    syncCustomNodesPanel();
    if (activeFocusKey) {
      const target = document.querySelector(`[data-focus-key="${CSS.escape(activeFocusKey)}"]`);
      if (target && !target.disabled) target.focus();
    }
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
  const dnsSyncers = [];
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
    dnsSyncers.push(sync);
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
  let hadCustomNodes = hasCustomNodes();
  for (const [id, key] of [
    ['mixed-port', 'mixedPort'],
    ['cdn', 'cdn'],
    ['custom-nodes', 'customNodes'],
    ['chain-relay-nodes', 'chainRelayNodes'],
  ]) {
    const input = $(`#${id}`);
    input.value = state[key];
    const update = () => {
      state[key] = input.value;
      save();
      if (id === 'custom-nodes') {
        const nowHasCustomNodes = hasCustomNodes();
        if (nowHasCustomNodes !== hadCustomNodes) {
          hadCustomNodes = nowHasCustomNodes;
          renderOptions();
        }
        scheduleRefreshCustomExitNames();
      }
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
    setTimeout(() => URL.revokeObjectURL(url), 10000);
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
      const chainRelayNodes = state.options['Chain Proxy'] ? parseChainRelayNodesList(state.chainRelayNodes) : [];

      const rawMixed = String(state.mixedPort ?? '').trim();
      let mixedPort = null;
      if (rawMixed !== '') {
        const portNum = Number(rawMixed);
        if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
          throw new Error('本地混合端口必须是 1 至 65535 的整数');
        }
        mixedPort = portNum;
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
          cdn: state.cdn === 'cdn',
          customProxies,
          chainRelayNodes,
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
  const presetStatus = $('#preset-status');
  function setPresetStatus(text, isError = false) {
    if (!presetStatus) return;
    presetStatus.className = isError ? 'hint-line preset-status error' : 'hint-line preset-status';
    presetStatus.textContent = text;
  }
  function buildPresetPayload() {
    let customProxies = [];
    if (state.customNodes.trim()) {
      try {
        customProxies = JSON.parse(state.customNodes);
      } catch {
        throw new Error('自定义节点必须是有效的 JSON 数组');
      }
    }
    if (!Array.isArray(customProxies)) throw new Error('自定义节点必须是 JSON 数组');
    const chainRelayNodes = parseChainRelayNodesList(state.chainRelayNodes);
    const rawMixed = String(state.mixedPort ?? '').trim();
    let mixedPort = null;
    if (rawMixed !== '') {
      const portNum = Number(rawMixed);
      if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
        throw new Error('本地混合端口必须是 1 至 65535 的整数');
      }
      mixedPort = portNum;
    }
    const validTargets = schema ? new Set(schema.targets.map((item) => item.id)) : null;
    const savedTargets = Array.isArray(state.targets)
      ? state.targets.filter((id) => !validTargets || validTargets.has(id))
      : [];
    const targets = savedTargets.length ? [...savedTargets] : [state.target];
    if (!targets.includes(state.target)) targets.unshift(state.target);
    return {
      targets,
      cdn: state.cdn === 'cdn',
      mixedPort,
      dnsCn: state.dnsCn,
      dnsForeign: state.dnsForeign,
      skipUnsupportedNodes: state.skipUnsupportedNodes,
      sources: state.sources.map((source) => ({
        id: source.id,
        label: source.label || '',
        kind: source.kind === 'file' ? 'file' : 'url',
        ...(source.kind === 'file' ? { file: source.file || '' } : { url: source.url || '' }),
        enabled: source.enabled !== false,
      })),
      options: state.options,
      groupDefaults: state.groupDefaults,
      customProxies,
      chainRelayNodes,
    };
  }
  function applyLoadedPreset(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('预设 JSON 必须是对象');
    }
    const incoming = raw['x-myProxyRules'] && typeof raw['x-myProxyRules'] === 'object' ? raw['x-myProxyRules'] : raw;
    if (Array.isArray(incoming.sources)) {
      files.clear();
      state.sources = incoming.sources.map((source, index) => ({
        id: typeof source.id === 'string' && source.id.trim() ? source.id : crypto.randomUUID(),
        label: String(source.label || `订阅 ${index + 1}`),
        kind: source.kind === 'file' ? 'file' : 'url',
        ...(source.kind === 'file'
          ? { file: typeof source.file === 'string' ? source.file : '' }
          : { url: typeof source.url === 'string' ? source.url : '' }),
        enabled: source.enabled !== false,
      }));
      if (!state.sources.length) state.sources.push(newSource());
    }
    if (incoming.options && typeof incoming.options === 'object' && !Array.isArray(incoming.options)) {
      state.options = { ...incoming.options };
      pruneUnknownOptions();
    }
    if (
      incoming.groupDefaults &&
      typeof incoming.groupDefaults === 'object' &&
      !Array.isArray(incoming.groupDefaults)
    ) {
      state.groupDefaults = { ...incoming.groupDefaults };
    }
    if (Array.isArray(incoming.targets)) {
      state.targets = incoming.targets.filter((id) => typeof id === 'string' && id.trim());
    }
    if (typeof incoming.target === 'string' && incoming.target.trim()) {
      state.target = incoming.target.trim();
    } else if (state.targets.length) {
      state.target = state.targets[0];
    }
    state.dnsCn = restoreDnsSelection(incoming.dnsCn, VALID_DNS_CN, DNS_CN_DEFAULT);
    state.dnsForeign = restoreDnsSelection(incoming.dnsForeign, VALID_DNS_FOREIGN, DNS_FOREIGN_DEFAULT);
    state.mixedPort = incoming.mixedPort === null || incoming.mixedPort === undefined ? '' : String(incoming.mixedPort);
    state.cdn = incoming.cdn === true || incoming.cdn === 'cdn' ? 'cdn' : 'raw';
    if (Array.isArray(incoming.customProxies)) {
      state.customNodes = incoming.customProxies.length ? JSON.stringify(incoming.customProxies, null, 2) : '';
    } else if (typeof incoming.customNodes === 'string') {
      state.customNodes = incoming.customNodes;
    }
    if (Array.isArray(incoming.chainRelayNodes)) {
      state.chainRelayNodes = incoming.chainRelayNodes
        .filter((item) => typeof item === 'string' && item.trim())
        .map((item) => item.trim())
        .join('\n');
    } else if (typeof incoming.chainRelayNodes === 'string') {
      state.chainRelayNodes = incoming.chainRelayNodes;
    }
    if (incoming.skipUnsupportedNodes !== undefined) {
      state.skipUnsupportedNodes = Boolean(incoming.skipUnsupportedNodes);
    }
    if (schema && !schema.targets.some((t) => t.id === state.target)) {
      state.target = 'singbox-json';
    }
    targetSelect.value = state.target;
    $('#mixed-port').value = state.mixedPort;
    $('#cdn').value = state.cdn;
    $('#custom-nodes').value = state.customNodes;
    const relayInput = $('#chain-relay-nodes');
    if (relayInput) relayInput.value = state.chainRelayNodes;
    hadCustomNodes = hasCustomNodes();
    dnsSyncers.forEach((sync) => sync());
    syncSkipUnsupported();
    const clearCacheButton = $('#clear-browser-cache');
    if (clearCacheButton) {
      clearCacheButton.addEventListener('click', () => {
        try {
          localStorage.removeItem(STORE);
          localStorage.removeItem(LAST);
        } catch {
          /* ignore */
        }
        window.location.reload();
      });
    }
    renderSources();
    refreshCustomExitNames();
    renderOptions();
    updateTargetHint();
    save();
  }
  const loadLocalBtn = $('#preset-load-local');
  const saveLocalBtn = $('#preset-save-local');
  const importJsonBtn = $('#preset-import-json');
  const exportJsonBtn = $('#preset-export-json');
  const presetFileInput = $('#preset-file-input');
  if (loadLocalBtn) {
    loadLocalBtn.addEventListener('click', async () => {
      try {
        const response = await fetch('/api/profile', {
          headers: { 'x-myproxy-request': '1' },
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || '读取本地预设失败');
        if (!data.exists) {
          setPresetStatus('尚未创建 .local/profile.yaml，可先点击「保存到 .local」。', true);
          return;
        }
        applyLoadedPreset(data.profile);
        setPresetStatus('已从 .local/profile.yaml 载入预设。');
      } catch (error) {
        setPresetStatus(error.message || '读取本地预设失败', true);
      }
    });
  }
  if (saveLocalBtn) {
    saveLocalBtn.addEventListener('click', async () => {
      try {
        const payload = buildPresetPayload();
        const response = await fetch('/api/profile', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-myproxy-request': '1' },
          body: JSON.stringify(payload),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || '保存本地预设失败');
        setPresetStatus('已保存到 .local/profile.yaml（权限 0600），可直接运行 ./tools/npmw run export:local。');
      } catch (error) {
        setPresetStatus(error.message || '保存本地预设失败', true);
      }
    });
  }
  if (exportJsonBtn) {
    exportJsonBtn.addEventListener('click', () => {
      try {
        const payload = buildPresetPayload();
        downloadFile(JSON.stringify(payload, null, 2) + '\n', 'myproxyrules-preset.json', 'application/json');
        setPresetStatus('已导出 JSON 预设备份（可能含订阅地址与节点凭证，请勿公开分享）。');
      } catch (error) {
        setPresetStatus(error.message || '导出预设失败', true);
      }
    });
  }
  if (importJsonBtn && presetFileInput) {
    importJsonBtn.addEventListener('click', () => {
      presetFileInput.value = '';
      presetFileInput.click();
    });
    presetFileInput.addEventListener('change', async () => {
      const file = presetFileInput.files?.[0];
      if (!file) return;
      try {
        if (file.size > 2 * 1024 * 1024) throw new Error('预设文件超过 2 MB 上限');
        const parsed = JSON.parse(await file.text());
        applyLoadedPreset(parsed);
        setPresetStatus('已导入 JSON 预设并保存到当前浏览器。');
      } catch (error) {
        setPresetStatus(error.message || '导入预设失败，请确认是有效的 JSON 文件', true);
      }
    });
  }

  document.querySelectorAll('[data-generate]').forEach((button) => button.addEventListener('click', generate));
  $('#download-last').disabled = !lastExport;
  $('#download-last').addEventListener('click', () => {
    if (lastExport) downloadFile(lastExport.text, lastExport.filename, lastExport.mimeType);
  });
  const clearCacheButton = $('#clear-browser-cache');
  if (clearCacheButton) {
    clearCacheButton.addEventListener('click', () => {
      try {
        localStorage.removeItem(STORE);
        localStorage.removeItem(LAST);
      } catch {
        /* ignore */
      }
      window.location.reload();
    });
  }
  renderSources();
  fetch('/api/schema')
    .then((response) => {
      if (!response.ok) throw new Error('无法读取项目设置');
      return response.json();
    })
    .then((value) => {
      schema = value;
      pruneUnknownOptions();
      if (!schema.targets.some((t) => t.id === state.target)) {
        state.target = 'singbox-json';
        targetSelect.value = state.target;
        save();
      }
      updateTargetHint();
      renderOptions();
      refreshCustomExitNames();
      $('#footer-status').textContent = '设置已就绪，选择导出格式后手动生成配置';
    })
    .catch(() => {
      $('#footer-status').textContent = '无法读取项目设置，请重新启动本地工作台';
      document.querySelectorAll('[data-generate]').forEach((button) => {
        button.disabled = true;
      });
    });
})();
