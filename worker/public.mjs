// Deny all paths other than the published feed and an exact content-addressed image.
export default {
  async fetch(request,env) {
    const {pathname}=new URL(request.url);
    const feed=pathname==='/v1/placements';
    if (request.method!=='GET' || (!feed && !/^\/media\/placements\/[0-9a-f]{64}\.webp$/.test(pathname)))
      return new Response(null,{status:404});
    const stub=env.PLACEMENTS.getByName('ipck-top');
    const res=await stub.fetch('https://store'+pathname);
    const out=new Response(res.body,res);
    out.headers.set('Access-Control-Allow-Origin','https://ipck.top');
    out.headers.set('X-Content-Type-Options','nosniff');
    out.headers.set('Cache-Control','no-store');
    return out;
  }
};
