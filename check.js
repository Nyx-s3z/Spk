// finds mistakes so the editor can mark them red
const { lex, parse } = require('./spark.js');
const words = ['print', 'ask', 'let', 'var', 'repeat', 'if', 'else', 'while', 'func', 'return', 'is', 'not', 'and', 'or', 'window', 'heading', 'text', 'background', 'button', 'page', 'title', 'image', 'link', 'input', 'container', 'style', 'on', 'click'];

module.exports = function check(code) {
  const problems = [];
  try {
    const tokens = lex(code);
    const known = new Set([...words, 'answer']);
    tokens.forEach((t, i) => {
      if (t.value === 'let' || t.value === 'var') known.add(tokens[i + 1]?.value);
      if (t.value === 'func') {
        if (tokens[i + 1]?.type === 'name') known.add(tokens[i + 1].value);
        for (let j = i + 2; j < tokens.length && tokens[j].value !== ')'; j++) {
          if (tokens[j].type === 'name') known.add(tokens[j].value);
        }
      }
    });
    for (const t of tokens) {
      if (t.type === 'name' && !known.has(t.value)) {
        problems.push({ at: t.at, length: t.value.length, why: `'${t.value}' doesnt exist` });
      }
    }
    parse(tokens);
  } catch (e) {
    // point at something visible, even if the mistake is at the very end
    let at = Math.min(e.at ?? 0, code.length);
    while (at > 0 && !code[at]?.trim()) at--;
    while (at > 0 && /\w/.test(code[at]) && /\w/.test(code[at - 1])) at--;
    const length = (code.slice(at).match(/^(\w+|.)/) || [' '])[0].length;
    if (!problems.some(p => p.at === at)) problems.push({ at, length, why: e.message });
  }
  return problems;
};
