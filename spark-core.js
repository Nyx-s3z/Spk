// Browser-friendly Spark interpreter. Async execution allows terminal-based ask prompts.
(function (global) {
  function lex(src) {
    const re = /\s+|#.*|(\d+(?:\.\d+)?)|"([^"\n]*)"|([A-Za-z_]\w*)|(==|!=|<=|>=|[-+*\/%<>=(){},;!])|(.)/g;
    const tokens=[];let m,line=1;
    while((m=re.exec(src))){const[raw,num,str,name,sym,bad]=m;
      if(num)tokens.push({type:"num",value:Number(num),line,at:m.index});
      else if(str!==undefined)tokens.push({type:"str",value:str,line,at:m.index});
      else if(name)tokens.push({type:"name",value:name,line,at:m.index});
      else if(sym)tokens.push({type:"sym",value:sym,line,at:m.index});
      else if(bad)throw Object.assign(new Error(bad==='"'?`Line ${line}: missing the closing "`:`Line ${line}: "${bad}" isn't allowed here`),{at:m.index});
      line+=raw.split("\n").length-1;
    }
    tokens.push({type:"end",value:"end of file",line,at:src.length});return tokens;
  }
  function parse(tokens){
    let pos=0;const peek=()=>tokens[pos],next=()=>tokens[pos++],is=v=>peek().type!=="str"&&peek().value===v;
    const fail=what=>{const before=tokens[pos-1],t=peek(),bad=!before||t.line===before.line?t:before;throw Object.assign(new Error(`Line ${bad.line}: expected ${what} here`),{at:bad.at});};
    const eat=v=>is(v)?next():fail("a "+v),ident=()=>peek().type==="name"?next().value:fail("a name or value");
    function block(){eat("{");const body=[];while(!is("}")){if(peek().type==="end")fail("a }");body.push(statement());}eat("}");return body;}
    function list(item){eat("(");const out=[];while(!is(")")){out.push(item());if(!is(")"))eat(",");}eat(")");return out;}
    function statement(){const n=command();if(!["if","while","repeat","func","button","container","onClick"].includes(n.type)){if(is(";"))next();else if(peek().type!=="end"&&!is("}")&&peek().line===tokens[pos-1].line)fail("a ; or a new line");}return n;}
    function command(){
      if(is("let")||is("var")){next();const name=ident();eat("=");return{type:"let",name,value:expr()};}
      if(is("print")){next();return{type:"print",value:expr()};}
      if(is("return")){next();return{type:"return",value:expr()};}
      if(["window","heading","text","background","title","image","input"].includes(peek().value)&&peek().type==="name")return{type:"screen",what:next().value,value:expr()};
      if(is("link")){next();return{type:"link",label:expr(),url:expr()};}
      if(is("style")){next();return{type:"style",property:expr(),value:expr()};}
      const look={color:"color",size:"font-size",font:"font-family",align:"text-align",round:"border-radius"};
      if(peek().type==="name"&&Object.hasOwn(look,peek().value)&&!["=","("].includes(tokens[pos+1].value)){const word=next().value;let value=expr();if(word==="size"||word==="round")value={type:"op",op:"+",left:value,right:{type:"value",value:"px"}};return{type:"style",property:{type:"value",value:look[word]},value};}
      if(is("page")){next();return{type:"page",name:expr()};}
      if(is("container")){next();return{type:"container",body:block()};}
      if(is("on")){next();eat("click");return{type:"onClick",body:block()};}
      if(is("button")){next();return{type:"button",label:expr(),body:block()};}
      if(is("repeat")){next();return{type:"repeat",times:expr(),body:block()};}
      if(is("while")){next();return{type:"while",test:expr(),body:block()};}
      if(is("if")){next();const n={type:"if",test:expr(),body:block(),other:[]};if(is("else")){next();n.other=is("if")?[statement()]:block();}return n;}
      if(is("func")){next();return{type:"func",name:ident(),params:list(ident),body:block()};}
      const e=expr();if(is("=")){if(e.type!=="var")fail("a variable name before the =");next();return{type:"assign",name:e.name,value:expr()};}return e;
    }
    function operator(level){if(level===2&&(is("is")||(is("!")&&tokens[pos+1].value==="is"))){const flipped=next().value==="!";if(flipped)next();else if(is("not")||is("!")){next();return"!=";}return flipped?"!=":"==";}return peek().type!=="str"&&levels[level].includes(peek().value)?next().value:null;}
    const levels=[["or"],["and"],["==","!="],["<",">","<=",">="],["+","-"],["*","/","%"]];
    function expr(level=0){if(level===2&&(is("not")||is("!"))){next();return{type:"not",value:expr(2)};}if(level===levels.length)return unary();let left=expr(level+1),op;while((op=operator(level)))left={type:"op",op,left,right:expr(level+1)};return left;}
    function unary(){if(is("-")){next();return{type:"op",op:"-",left:{type:"value",value:0},right:unary()};}const t=peek();if(is("ask")){next();return{type:"ask",prompt:expr()};}if(t.type==="num"||t.type==="str"){next();return{type:"value",value:t.value};}if(is("(")){next();const e=expr();eat(")");return e;}const name=ident();return is("(")?{type:"call",name,args:list(expr)}:{type:"var",name};}
    const program=[];while(peek().type!=="end")program.push(statement());return program;
  }
  const same=(a,b)=>typeof a==="string"&&typeof b==="string"?a.toLowerCase()===b.toLowerCase():a===b;
  const ops={"+":(a,b)=>a+b,"-":(a,b)=>a-b,"*":(a,b)=>a*b,"/":(a,b)=>a/b,"%":(a,b)=>a%b,"<":(a,b)=>a<b,">":(a,b)=>a>b,"<=":(a,b)=>a<=b,">=":(a,b)=>a>=b,"==":same,"!=":(a,b)=>!same(a,b),and:(a,b)=>Boolean(a&&b),or:(a,b)=>Boolean(a||b)};
  class Return{constructor(value){this.value=value;}}
  async function execute(source,host,session){
    const buttons=[];let last=-1;const root=session?.scope||Object.create(null);
    function find(scope,name){if(!(name in scope))throw new Error('"'+name+'" is not defined');while(!Object.hasOwn(scope,name))scope=Object.getPrototypeOf(scope);return scope;}
    async function run(node,scope){
      if(host.shouldStop?.())throw new Error("Execution stopped.");
      if(Array.isArray(node)){for(const n of node)await run(n,scope);return;}
      switch(node.type){
        case"value":return node.value;
        case"var":return find(scope,node.name)[node.name];
        case"let":scope[node.name]=await run(node.value,scope);return;
        case"assign":find(scope,node.name)[node.name]=await run(node.value,scope);return;
        case"print":host.print(String(await run(node.value,scope)));return;
        case"screen":{const id=["heading","text","image","input"].includes(node.what)?buttons.length:undefined;host.draw({what:node.what,value:String(await run(node.value,scope)),id});if(id!==undefined){last=id;buttons.push({body:[],scope});}return;}
        case"link":{const id=buttons.length;host.draw({what:"link",value:String(await run(node.label,scope)),url:String(await run(node.url,scope)),id});last=id;buttons.push({body:[],scope});return;}
        case"style":host.draw({what:"style",property:String(await run(node.property,scope)),value:String(await run(node.value,scope))});return;
        case"page":host.draw({what:"page",value:String(await run(node.name,scope))});return;
        case"container":host.draw({what:"container",action:"start"});await run(node.body,scope);host.draw({what:"container",action:"end"});return;
        case"onClick":if(last<0)throw new Error("on click must come after an element");buttons[last]={body:node.body,scope};return;
        case"button":{const id=buttons.length;host.draw({what:"button",value:String(await run(node.label,scope)),id});last=id;buttons.push({body:node.body,scope});return;}
        case"not":return !await run(node.value,scope);
        case"op":{const a=await run(node.left,scope);if(node.op==="and"&&!a)return false;if(node.op==="or"&&a)return true;return ops[node.op](a,await run(node.right,scope));}
        case"ask":return scope.answer=await host.ask(String(await run(node.prompt,scope)));
        case"repeat":{const n=await run(node.times,scope);for(let i=0;i<n;i++)await run(node.body,scope);return;}
        case"if":await run(await run(node.test,scope)?node.body:node.other,scope);return;
        case"while":{let guard=0;while(await run(node.test,scope)){if(++guard>100000)throw new Error("Loop stopped: too many repetitions.");await run(node.body,scope);}return;}
        case"func":scope[node.name]={...node,scope};return;
        case"return":throw new Return(await run(node.value,scope));
        case"call":{const fn=find(scope,node.name)[node.name];if(fn?.type!=="func")throw new Error('"'+node.name+'" is not a function');const local=Object.create(fn.scope);for(let i=0;i<fn.params.length;i++)local[fn.params[i]]=await run(node.args[i]??{type:"value",value:0},scope);try{await run(fn.body,local);}catch(e){if(e instanceof Return)return e.value;throw e;}return 0;}
      }
    }
    const program=parse(lex(source));await run(program,root);
    return{runClick:async id=>{const b=buttons[id];if(b)await run(b.body,b.scope);},buttonCount:buttons.length,scope:root};
  }
  global.SparkCore={lex,parse,execute,createSession:()=>({scope:Object.create(null)})};
})(window);
