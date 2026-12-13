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
    dnsCn: restoreDnsSelection(stored.dnsCn, VALID_DNS_CN, DNS_CN_DEFAULT),
    dnsForeign: restoreDnsSelection(stored.dnsForeign, VALID_DNS_FOREIGN, DNS_FOREIGN_DEFAULT),
    mixedPort: stored.mixedPort || '',
    cdn: stored.cdn || 'raw',
    customNodes: stored.customNodes || '',
    skipUnsupportedNodes: stored.skipUnsupportedNodes !== undefined ? Boolean(stored.skipUnsupportedNodes) : true,
  };
  let schema;
  let lastConfig = '';
  try {
    lastConfig = localStorage.getItem(LAST) || '';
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

  function renderOptions() {
    const groups = new Map(schema.groups.map((group) => [group.option, group]));
    const serviceList = $('#service-list');
    const networkList = $('#network-options');
    const nodeList = $('#node-options');
    serviceList.replaceChildren();
    networkList.replaceChildren();
    nodeList.replaceChildren();
    for (const option of schema.options) {
      const group = groups.get(option.name);
      if (group) {
        const card = node('article', 'service-card');
        const top = node('div', 'service-top');
        const label = node('div');
        label.append(node('h2', '', group.name));
        top.append(label);
        if (
          Object.hasOwn(state.groupDefaults, group.name) &&
          !group.choices.includes(state.groupDefaults[group.name])
        ) {
          delete state.groupDefaults[group.name];
          save();
        }
        const select = makeSelect(
          group.choices.map((choice) => [choice, choice]),
          state.groupDefaults[group.name] || group.first,
        );
        select.disabled = !optionValue(option);
        top.append(
          makeToggle(optionValue(option), (value) => {
            state.options[option.name] = value;
            select.disabled = !value;
            save();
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
      text.append(
        node(
          'p',
          option.supported ? '' : 'unsupported',
          option.supported ? option.description : 'sing-box 官方客户端暂无对应的隐藏策略组能力，此项不参与生成。',
        ),
      );
      row.append(
        text,
        makeToggle(
          optionValue(option),
          (value) => {
            state.options[option.name] = value;
            save();
          },
          !option.supported,
        ),
      );
      (networkNames.has(option.name) ? networkList : nodeList).append(row);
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

  function validate(config) {
    if (
      !config ||
      !Array.isArray(config.outbounds) ||
      !Array.isArray(config.inbounds) ||
      !Array.isArray(config.dns?.servers) ||
      !Array.isArray(config.route?.rules) ||
      !Array.isArray(config.route?.rule_set)
    )
      throw new Error('生成的配置结构不完整');
    const tags = new Set();
    config.outbounds.forEach((outbound) => {
      if (!outbound.tag || tags.has(outbound.tag)) throw new Error('出站名称缺失或重复');
      tags.add(outbound.tag);
    });
    config.outbounds.forEach((outbound) => {
      if ((outbound.outbounds || []).some((name) => !tags.has(name)))
        throw new Error(`策略组 ${outbound.tag} 引用了不存在的出口`);
      if (outbound.default && !outbound.outbounds?.includes(outbound.default))
        throw new Error(`策略组 ${outbound.tag} 默认出口无效`);
      if (outbound.detour && !tags.has(outbound.detour)) throw new Error(`节点 ${outbound.tag} 的链式出口不存在`);
    });
    if (config.dns.servers.some((server) => server.detour && !tags.has(server.detour)))
      throw new Error('DNS 引用了不存在的出口');
  }
  function download(text) {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'sing-box-config.json';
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
  async function generate() {
    const status = $('#export-status');
    setPage('export');
    showIssues([]);
    document.querySelectorAll('[data-generate]').forEach((button) => {
      button.disabled = true;
    });
    status.className = 'result';
    status.textContent = '正在拉取订阅并检查配置…';
    try {
      const selected = state.sources.filter((source) => source.enabled !== false);
      if (!selected.length) throw new Error('请至少启用一个订阅');
      const sources = [];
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
      let customProxies = [];
      if (state.customNodes.trim()) {
        try {
          customProxies = JSON.parse(state.customNodes);
        } catch {
          throw new Error('自定义节点必须是有效的 JSON 数组');
        }
      }
      if (!Array.isArray(customProxies)) throw new Error('自定义节点必须是 JSON 数组');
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
          sources,
          options: state.options,
          groupDefaults: enabledGroupDefaults,
          dnsCn: state.dnsCn,
          dnsForeign: state.dnsForeign,
          mixedPort,
          cdn: state.cdn === 'cdn',
          customProxies,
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
      validate(result.config);
      const text = `${JSON.stringify(result.config, null, 2)}\n`;
      lastConfig = text;
      let persisted = true;
      try {
        localStorage.setItem(LAST, text);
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
      status.textContent = parts.length ? `配置已生成。${parts.join('；')}。` : '配置检查通过，已准备下载。';
      if (!persisted) status.textContent += ' 浏览器无法保存上次结果，请保留下载的文件。';
      $('#footer-status').textContent = skipped.length
        ? `最近一次生成成功（已跳过 ${skipped.length} 个节点）`
        : '最近一次生成成功';
      download(text);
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
  $('#download-last').disabled = !lastConfig;
  $('#download-last').addEventListener('click', () => {
    if (lastConfig) download(lastConfig);
  });
  renderSources();
  fetch('/api/schema')
    .then((response) => {
      if (!response.ok) throw new Error('无法读取项目设置');
      return response.json();
    })
    .then((value) => {
      schema = value;
      renderOptions();
      $('#footer-status').textContent = '设置已就绪，手动生成配置';
    })
    .catch(() => {
      $('#footer-status').textContent = '无法读取项目设置，请重新启动本地工作台';
      document.querySelectorAll('[data-generate]').forEach((button) => {
        button.disabled = true;
      });
    });
})();
