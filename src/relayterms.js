// Check only this group's local table after the writer stops. No vocabulary
// is copied into the relay directory or to another worker.
async function checkRelayGlossary(out){
 const file=await (await out.getFileHandle('glossary.tsv')).getFile();
 if(file.size>8*1024*1024)throw Error('本组术语表超过 8 MB，请先检查。');
 const text=unpack(await file.arrayBuffer()).text;
 if(!text.trim())throw Error('本组术语表为空，请检查文件是否写完。');
 const {errors}=parseGlossary(text);
 if(errors.length)throw Error('本组术语表格式异常。'+errors[0]);
}
