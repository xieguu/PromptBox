import { copyFileSync, existsSync, readFileSync } from 'node:fs';
const dist=new URL('../dist/',import.meta.url), file=(s)=>new URL(s,dist);
if(!existsSync(file('approved/index.html')))throw new Error('Missing approved UI source');
const current=readFileSync(file('index.html'),'utf8');
if(current.includes('id="root"'))copyFileSync(file('index.html'),file('classic.html'));
if(!existsSync(file('classic.html')))throw new Error('Missing legacy IndexedDB UI build');
copyFileSync(file('approved/index.html'),file('index.html'));
console.log('Approved PromptBox v2 is the default screen; classic IndexedDB UI retained at classic.html');
