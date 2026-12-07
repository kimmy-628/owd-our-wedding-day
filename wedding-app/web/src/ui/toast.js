// 화면 아래 잠깐 뜨는 알림. action 을 주면 "되돌리기" 같은 버튼이 붙는다.
import { esc } from './html.js';

let timer = null;
export function toast(message, { action = null, onAction = null, ms = 5000 } = {}) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    document.body.appendChild(el);
  }
  el.innerHTML = `<span>${esc(message)}</span>${action ? `<button type="button">${esc(action)}</button>` : ''}`;
  el.className = 'show';
  if (action) {
    el.querySelector('button').onclick = async () => {
      el.className = '';
      if (onAction) await onAction();
    };
  }
  clearTimeout(timer);
  timer = setTimeout(() => { el.className = ''; }, ms);
}
