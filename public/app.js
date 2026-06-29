document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('payment-form');
  const amountInput = document.getElementById('amount');
  const payBtn = document.getElementById('pay-btn');
  const messageEl = document.getElementById('message');

  function showError(text) {
    messageEl.textContent = text;
    messageEl.className = 'message error';
  }

  function clearMessage() {
    messageEl.className = 'message';
    messageEl.textContent = '';
  }

  function setLoading(loading) {
    payBtn.disabled = loading;
    payBtn.classList.toggle('loading', loading);
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearMessage();

    const amount = amountInput.value.trim();
    if (!amount || parseFloat(amount) <= 0) {
      showError('Please enter a valid amount.');
      amountInput.focus();
      return;
    }

    setLoading(true);

    try {
      const response = await fetch('/api/create-payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        showError(data.error || 'Unable to start payment. Please try again.');
        setLoading(false);
        return;
      }

      // Redirect the customer to the Payzaty hosted checkout page.
      if (data.redirect_url) {
        window.location.href = data.redirect_url;
      } else {
        showError('Payment link was not returned. Please try again.');
        setLoading(false);
      }
    } catch (err) {
      console.error('Payment error:', err);
      showError('Network error. Please check your connection and try again.');
      setLoading(false);
    }
  });
});
