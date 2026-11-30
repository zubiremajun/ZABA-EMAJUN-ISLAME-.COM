// chat-ui.js - WhatsApp-style message bar for dashboard.html and admin-dashboard.html
// Puts the text box and the paperclip inside one rounded box, and shows
// the microphone when the box is empty and the send arrow when there is text.
// It does not change how messages are sent.
(function () {
  function enhance(bar) {
    if (!bar || bar.dataset.wa) return;
    var input = bar.querySelector('input[type=text]');
    var attach = bar.querySelector('#chatImgBtn, #chImgBtn');
    var mic = bar.querySelector('#chatMic, #chMic');
    var send = bar.querySelector('button.send');
    if (!input || !attach || !mic || !send) return;
    bar.dataset.wa = "1";

    var pill = document.createElement('div');
    pill.className = 'wa-pill';
    bar.insertBefore(pill, bar.firstChild);
    pill.appendChild(input);
    pill.appendChild(attach);

    function sync() {
      var has = input.value.trim().length > 0;
      send.style.display = has ? '' : 'none';
      mic.style.display = has ? 'none' : '';
    }
    input.addEventListener('input', sync);
    sync();
    // the page clears the box by code after sending, so check now and then
    var timer = setInterval(function () {
      if (!document.body.contains(bar)) { clearInterval(timer); return; }
      sync();
    }, 300);
  }

  function run() {
    var bars = document.querySelectorAll('.chat-bar, .ch-bar');
    for (var i = 0; i < bars.length; i++) enhance(bars[i]);
  }

  new MutationObserver(run).observe(document.body, { childList: true, subtree: true });
  run();
})();
