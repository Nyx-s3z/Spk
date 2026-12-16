// Spark: a tiny programming language. Run with: node spark.js example.spk
const fs = require('fs');

// 1. LEXER: turns text into a list of tokens
function lex(src) {
  const re = /\s+|#.*|(\d+(?:\.\d+)?)|"([^"\n]*)"|([A-Za-z_]\w*)|(==|!=|<=|>=|[-+*\/%<>=(){},;!])|(.)/g;
  const tokens = [];
  let m, line = 1;
  while ((m = re.exec(src))) {
    const [text, num, str, name, sym, bad] = m;
    if (num) tokens.push({ type: 'num', value: Number(num), line, at: m.index });
    else if (str !== undefined) tokens.push({ type: 'str', value: str, line, at: m.index });
    else if (name) tokens.push({ type: 'name', value: name, line, at: m.index });
    else if (sym) tokens.push({ type: 'sym', value: sym, line, at: m.index });
    else if (bad) throw Object.assign(new Error(bad === '"' ? `Line ${line}: missing the closing "` : `Line ${line}: "${bad}" isn't allowed here`), { at: m.index });
    line += text.split('\n').length - 1;
  }
  tokens.push({ type: 'end', value: 'end of file', line, at: src.length });
  return tokens;
}

// 2. PARSER: turns tokens into a tree
function parse(tokens) {
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];
  const is = v => peek().type !== 'str' && peek().value === v;
  const fail = what => {
    const before = tokens[pos - 1], t = peek();
    const missing = !before || t.line === before.line ? t : before;
    throw Object.assign(new Error(`Line ${missing.line}: expected ${what} here`), { at: missing.at });
  };
  const eat = v => is(v) ? next() : fail(`a ${v}`);
  const ident = () => peek().type === 'name' ? next().value : fail('a name or value');

  function block() {
    eat('{');
    const body = [];
    while (!is('}')) {
      if (peek().type === 'end') fail('a }');
      body.push(statement());
    }
    eat('}');
    return body;
  }
  function list(item) {
    eat('(');
    const out = [];
    while (!is(')')) {
      out.push(item());
      if (!is(')')) eat(',');
    }
    eat(')');
    return out;
  }
  function statement() {
    const node = command();
    // blocks end with }, everything else ends with ;
    if (!['if', 'while', 'repeat', 'func', 'button', 'container', 'onClick'].includes(node.type)) {
      // a ; or a new line ends a command
      if (is(';')) next();
      else if (peek().type !== 'end' && !is('}') && peek().line === tokens[pos - 1].line) fail('a ; or a new line');
    }
    return node;
  }
  function command() {
    if (is('let') || is('var')) { next(); const name = ident(); eat('='); return { type: 'let', name, value: expr() }; }
    if (is('print')) { next(); return { type: 'print', value: expr() }; }
    if (is('return')) { next(); return { type: 'return', value: expr() }; }
    if (['window', 'heading', 'text', 'background', 'title', 'image', 'input'].includes(peek().value) && peek().type === 'name') {
      return { type: 'screen', what: next().value, value: expr() };
    }
    if (is('link')) { next(); return { type: 'link', label: expr(), url: expr() }; }
    if (is('style')) { next(); return { type: 'style', property: expr(), value: expr() }; }
    if (is('page')) { next(); return { type: 'page', name: expr() }; }
    if (is('container')) { next(); return { type: 'container', body: block() }; }
    if (is('on')) { next(); eat('click'); return { type: 'onClick', body: block() }; }
    if (is('button')) { next(); return { type: 'button', label: expr(), body: block() }; }
    if (is('repeat')) { next(); return { type: 'repeat', times: expr(), body: block() }; }
    if (is('while')) { next(); return { type: 'while', test: expr(), body: block() }; }
    if (is('if')) {
      next();
      const node = { type: 'if', test: expr(), body: block(), other: [] };
      if (is('else')) { next(); node.other = is('if') ? [statement()] : block(); }
      return node;
    }
    if (is('func')) { next(); return { type: 'func', name: ident(), params: list(ident), body: block() }; }
    const e = expr();
    if (is('=')) {
      if (e.type !== 'var') fail('a variable name before the =');
      next();
      return { type: 'assign', name: e.name, value: expr() };
    }
    return e;
  }
  // reads an operator if the next one belongs to this priority level
  function operator(level) {
    if (level === 2 && (is('is') || (is('!') && tokens[pos + 1].value === 'is'))) {
      const flipped = next().value === '!';
      if (flipped) next();
      else if (is('not') || is('!')) { next(); return '!='; }
      return flipped ? '!=' : '==';
    }
    return peek().type !== 'str' && levels[level].includes(peek().value) ? next().value : null;
  }
  // lowest priority first
  const levels = [['or'], ['and'], ['==', '!='], ['<', '>', '<=', '>='], ['+', '-'], ['*', '/', '%']];
  function expr(level = 0) {
    if (level === 2 && (is('not') || is('!'))) { next(); return { type: 'not', value: expr(2) }; }
    if (level === levels.length) return unary();
    let left = expr(level + 1), op;
    while ((op = operator(level))) left = { type: 'op', op, left, right: expr(level + 1) };
    return left;
  }
  function unary() {
    if (is('-')) { next(); return { type: 'op', op: '-', left: { type: 'value', value: 0 }, right: unary() }; }
    const t = peek();
    if (is('ask')) { next(); return { type: 'ask', prompt: expr() }; }
    if (t.type === 'num' || t.type === 'str') { next(); return { type: 'value', value: t.value }; }
    if (is('(')) { next(); const e = expr(); eat(')'); return e; }
    const name = ident();
    return is('(') ? { type: 'call', name, args: list(expr) } : { type: 'var', name };
  }

  const program = [];
  while (peek().type !== 'end') program.push(statement());
  return program;
}

// 3. INTERPRETER: walks the tree and does what it says
// capital letters don't matter when comparing text
const same = (a, b) => typeof a === 'string' && typeof b === 'string' ? a.toLowerCase() === b.toLowerCase() : a === b;
const ops = {
  '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b,
  '%': (a, b) => a % b, '<': (a, b) => a < b, '>': (a, b) => a > b,
  '<=': (a, b) => a <= b, '>=': (a, b) => a >= b, '==': (a, b) => same(a, b), '!=': (a, b) => !same(a, b),
  and: (a, b) => Boolean(a && b), or: (a, b) => Boolean(a || b),
};
class Return { constructor(value) { this.value = value; } }

// talks to the editor, which draws the window
const buttons = [], clicks = [];
let lastElement = -1;
function send(message) {
  if (!process.env.SPARK_STUDIO) throw new Error('Windows only work inside Spark Studio');
  process.stdout.write('\x01' + JSON.stringify(message) + '\n');
}

// waits for the person to type a line
function input(question, raw) {
  if (!raw) process.stdout.write(question + ' ');
  const byte = Buffer.alloc(1), bytes = [];
  for (;;) {
    let n;
    try { n = fs.readSync(0, byte, 0, 1); }
    catch (e) { if (e.code === 'EAGAIN') continue; if (e.code === 'EOF') break; throw e; }
    if (n === 0 || byte[0] === 10) break;
    bytes.push(byte[0]);
  }
  const text = Buffer.from(bytes).toString().trim();
  // a button was clicked while we were waiting for an answer: save it for later
  if (!raw && text[0] === '\x02') { clicks.push(Number(text.slice(1))); return input('', false); }
  // numbers become real numbers so math works
  return text !== '' && !isNaN(text) ? Number(text) : text;
}

function find(scope, name) {
  if (!(name in scope)) throw new Error(`"${name}" is not defined`);
  while (!Object.hasOwn(scope, name)) scope = Object.getPrototypeOf(scope);
  return scope;
}
function run(node, scope) {
  if (Array.isArray(node)) { for (const n of node) run(n, scope); return; }
  switch (node.type) {
    case 'value': return node.value;
    case 'var': return find(scope, node.name)[node.name];
    case 'let': scope[node.name] = run(node.value, scope); return;
    case 'assign': find(scope, node.name)[node.name] = run(node.value, scope); return;
    case 'print': console.log(run(node.value, scope)); return;
    case 'screen': {
      const id = ['heading', 'text', 'image', 'input'].includes(node.what) ? buttons.length : undefined;
      send({ what: node.what, value: String(run(node.value, scope)), id });
      if (id !== undefined) { lastElement = id; buttons.push({ body: [], scope }); }
      return;
    }
    case 'link': {
      const id = buttons.length;
      send({ what: 'link', value: String(run(node.label, scope)), url: String(run(node.url, scope)), id });
      lastElement = id; buttons.push({ body: [], scope }); return;
    }
    case 'style': send({ what: 'style', property: String(run(node.property, scope)), value: String(run(node.value, scope)) }); return;
    case 'page': send({ what: 'page', value: String(run(node.name, scope)) }); return;
    case 'container': send({ what: 'container', action: 'start' }); run(node.body, scope); send({ what: 'container', action: 'end' }); return;
    case 'onClick':
      if (lastElement < 0) throw new Error('on click must come after an element');
      buttons[lastElement] = { body: node.body, scope }; return;
    case 'button': {
      const id = buttons.length;
      send({ what: 'button', value: String(run(node.label, scope)), id });
      lastElement = id; buttons.push({ body: node.body, scope }); return;
    }
    case 'not': return !run(node.value, scope);
    case 'op': return ops[node.op](run(node.left, scope), run(node.right, scope));
    case 'ask': return scope.answer = input(run(node.prompt, scope));
    case 'repeat': { const times = run(node.times, scope); for (let i = 0; i < times; i++) run(node.body, scope); return; }
    case 'if': run(run(node.test, scope) ? node.body : node.other, scope); return;
    case 'while': while (run(node.test, scope)) run(node.body, scope); return;
    case 'func': scope[node.name] = { ...node, scope }; return;
    case 'return': throw new Return(run(node.value, scope));
    case 'call': {
      const fn = find(scope, node.name)[node.name];
      if (fn?.type !== 'func') throw new Error(`"${node.name}" is not a function`);
      const local = Object.create(fn.scope);
      fn.params.forEach((p, i) => { local[p] = run(node.args[i] ?? { type: 'value', value: 0 }, scope); });
      try { run(fn.body, local); } catch (e) { if (e instanceof Return) return e.value; throw e; }
      return 0;
    }
  }
}

// Studio sends the unsaved editor contents as one JSON line over stdin.
// The first line is reserved for source code; later lines remain available for ask/buttons.
function readEditorSource() {
  const byte = Buffer.alloc(1), bytes = [];
  for (;;) {
    let n;
    try { n = fs.readSync(0, byte, 0, 1); }
    catch (e) {
      if (e.code === 'EAGAIN') continue;
      if (e.code === 'EOF') break;
      throw e;
    }
    if (n === 0 || byte[0] === 10) break;
    bytes.push(byte[0]);
  }
  const message = Buffer.from(bytes).toString('utf8');
  if (message[0] !== '\x03') throw new Error('Spark Studio did not send editor code.');
  return JSON.parse(message.slice(1));
}

function main() {
try {
  const target = process.argv[2];
  const source = target === '--editor'
    ? readEditorSource()
    : fs.readFileSync(target || String(input('Which file do you want to run?')).replaceAll('"', ''), 'utf8');
  run(parse(lex(source)), Object.create(null));
  // stay open and run a button's code each time it is clicked (Stop ends this)
  while (buttons.length) {
    const id = clicks.length ? clicks.shift() : Number(String(input('', true)).slice(1) || NaN);
    const button = buttons[id];
    if (button) run(button.body, button.scope);
  }
} catch (e) {
  console.error(e instanceof Return ? 'return can only be used inside a func' : e.message);
  process.exitCode = 1;
}

// keeps the window open so you can read the output
if (process.stdin.isTTY) input('\nPress Enter to close');
}

if (require.main === module) main();
else module.exports = { lex, parse };
