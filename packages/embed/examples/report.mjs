await MetricCanvas.ready;
(() => {
  const status = document.querySelector('#report-status');
  const statusMessage = document.querySelector('#report-status-message');
  const search = new URLSearchParams(window.location.search);
  const pageUrl = search.get('page') || '/pages/tokens-report.json';
  search.delete('page');

  function showReady() {
    document.body.dataset.reportReady = 'true';
    status.dataset.state = 'ready';
    statusMessage.textContent = '看板报告已就绪';
  }

  function showError(message) {
    document.body.dataset.reportReady = 'false';
    status.dataset.state = 'error';
    status.setAttribute('role', 'alert');
    statusMessage.textContent = message;
  }

  function reportTitle(pageDocument) {
    for (const section of pageDocument.sections || []) {
      const header = (section.components || []).find(
        (component) => component.type === 'reportHeader',
      );
      if (typeof header?.props?.title === 'string') {
        return header.props.title;
      }
    }
    return pageDocument.id || '看板报告';
  }

  async function renderReport() {
    try {
      const response = await fetch(pageUrl, {
        credentials: 'same-origin',
        headers: { accept: 'application/json' },
      });
      if (!response.ok) {
        throw new Error(`页面文档加载失败：HTTP ${response.status}`);
      }

      const pageDocument = await response.json();
      document.title = `${reportTitle(pageDocument)} · MetricCanvas`;
      window.reportPageDocument = pageDocument;
      window.reportRuntime = MetricCanvas.mount('#dashboard', {
        document: pageDocument,
        initialSearch: search.toString(),
        onEvent(event) {
          if (event.type === 'ready') {
            showReady();
            return;
          }
          if (event.type === 'invalid') {
            showError(`页面文档校验失败：${event.errors.length} 个错误`);
            return;
          }
          if (event.type === 'configuration-error') {
            showError(`统一运行时接入配置错误：${event.code}`);
          }
        },
      });
    } catch (error) {
      showError(error instanceof Error ? error.message : String(error));
    }
  }

  void renderReport();
})();
