(() => {
  const form = document.getElementById('business-inquiry');
  const status = document.getElementById('inquiry-status');
  const button = form.querySelector('button');
  const config = window.PEG_CONFIG;
  const hostPattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

  function sourceHost() {
    const source = new URLSearchParams(location.search).get('source');
    if (source && source.length <= 253 && hostPattern.test(source)) return source.toLowerCase();
    if (document.referrer) {
      try { return new URL(document.referrer).hostname.toLowerCase() || location.hostname; }
      catch { /* A direct visit has no referring site. */ }
    }
    return location.hostname;
  }

  button.disabled = false;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled) return;
    const fields = new FormData(form);
    const company = fields.get('company').trim();
    const name = fields.get('name').trim();
    if (!name || !company) {
      status.textContent = 'Please enter your name and company.';
      return;
    }
    const message = ['Company: ' + company, 'Source: ' + sourceHost()];
    const useCase = fields.get('use_case').trim();
    if (useCase) message.push('', useCase);

    button.disabled = true;
    status.textContent = 'Sending…';
    try {
      const response = await fetch(config.SUPABASE_URL + '/rest/v1/contact_submissions', {
        method: 'POST',
        headers: { apikey: config.SUPABASE_ANON, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify({ name, email: fields.get('email').trim(), subject: 'ChatGPT for business', message: message.join('\n'), status: 'new' })
      });
      if (!response.ok) throw new Error('Delivery failed');
      form.reset();
      status.textContent = 'Pegasus received your inquiry. We’ll follow up by email.';
    } catch {
      status.textContent = 'Your inquiry could not be confirmed. Please try again or email pegasuslendersgroup@gmail.com.';
      button.disabled = false;
    }
  });
})();
