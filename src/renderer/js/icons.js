const svgNamespace = 'http://www.w3.org/2000/svg';

export function icon(name) {
  const svg = document.createElementNS(svgNamespace, 'svg');
  const use = document.createElementNS(svgNamespace, 'use');
  svg.setAttribute('class', 'ico');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', '#icon-' + name);
  svg.append(use);
  return svg;
}

export function iconButton(name, label, onClick, className = '') {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `icon-btn ${className}`.trim();
  button.title = label;
  button.setAttribute('aria-label', label);
  button.append(icon(name));
  button.addEventListener('click', onClick);
  return button;
}

export function setIcon(button, name, label, title = label) {
  button.querySelector('use').setAttribute('href', '#icon-' + name);
  button.setAttribute('aria-label', label);
  button.title = title;
}
