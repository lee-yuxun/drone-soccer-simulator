// Original, deterministic stadium materials. No downloaded game textures.
export function turfPixels(width = 768, height = 384, length = 6) {
  const pixels = new Uint8Array(width * height * 4);
  let seed = 0x724a9c31;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const stripe = Math.floor(x / width * Math.ceil(length * 2)) % 2;
    const grain = (random() - .5) * 15;
    const fiber = Math.sin(x * .83 + y * .19) * 2.1 + Math.sin(y * .38 + x * .06) * 1.8;
    const n = grain + fiber;
    const i = (y * width + x) * 4;
    pixels[i] = (stripe ? 51 : 43) + n * .65;
    pixels[i+1] = (stripe ? 120 : 104) + n;
    pixels[i+2] = (stripe ? 66 : 57) + n * .65;
    pixels[i+3] = 255;
  }
  return pixels;
}

export function createStadiumDetail(T) {
  const group = new T.Group();
  // A restrained horizon and overhead wash, rendered behind the playable volume.
  const sky = new T.Mesh(new T.SphereGeometry(58, 32, 16), new T.ShaderMaterial({
    side: T.BackSide, depthWrite: false, fog: false,
    uniforms: { low: {value:new T.Color(0x172c3d)}, high:{value:new T.Color(0x070e1c)}, glow:{value:new T.Color(0x46677a)} },
    vertexShader: 'varying vec3 dir; void main(){ dir=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `uniform vec3 low; uniform vec3 high; uniform vec3 glow; varying vec3 dir;
      void main(){ vec3 d=normalize(dir); float h=smoothstep(-0.05,0.72,d.y);
      vec3 c=mix(low,high,h); c=mix(c,glow,0.24*exp(-abs(d.y-0.06)*12.0));
      gl_FragColor=vec4(c,1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`
  }));
  sky.renderOrder = -10;
  group.add(sky);
  const box = new T.BoxGeometry(1, 1, 1);
  const matrix = new T.Matrix4();
  function instances(positions, scale, color, emissive=0) {
    const material = new T.MeshStandardMaterial({color, roughness:.65, metalness:.12,
      emissive:color, emissiveIntensity:emissive});
    const mesh = new T.InstancedMesh(box, material, positions.length);
    positions.forEach((p,i)=>{matrix.makeScale(...scale);matrix.setPosition(...p);mesh.setMatrixAt(i,matrix);});
    group.add(mesh);
  }
  const seats=[], rails=[], risers=[], lamps=[];
  for (const side of [-1,1]) {
    for (let row=0;row<5;row++) {
      risers.push([0, .08+row*.28, side*(5.6+row*.43)]);
      for (let col=0;col<52;col++) {
        const x=(col-25.5)*.42;
        seats.push([x,.25+row*.28,side*(5.6+row*.43)]);
      }
    }
    for (let x=-10;x<=10;x+=2) {
      rails.push([x, 4.65, side*5.15]);
      lamps.push([x,4.60,side*5.13]);
    }
  }
  instances(risers,[22.4,.20,.42],0x172633);
  instances(seats,[.31,.10,.26],0x304b5d);
  instances(rails,[1.78,.13,.23],0x243b4e);
  instances(lamps,[1.50,.035,.15],0xa6deed,1.1);
  const grid = [];
  for (let x=-20;x<=20;x++) grid.push(x,-.063,-15,x,-.063,15);
  for (let z=-15;z<=15;z++) grid.push(-20,-.063,z,20,-.063,z);
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(grid,3));
  group.add(new T.LineSegments(geometry,new T.LineBasicMaterial({color:0x58788a,transparent:true,opacity:.22,depthWrite:false})));
  return group;
}

export function createTurfSurface(T, field) {
  const width=768, height=384;
  const texture=new T.DataTexture(turfPixels(width,height,field.length),width,height,T.RGBAFormat);
  texture.colorSpace=T.SRGBColorSpace;
  texture.generateMipmaps=true;
  texture.minFilter=T.LinearMipmapLinearFilter;
  texture.magFilter=T.LinearFilter;
  texture.needsUpdate=true;
  const material=new T.MeshStandardMaterial({map:texture,roughness:.98,metalness:0});
  const mesh=new T.Mesh(new T.PlaneGeometry(field.length,field.width),material);
  mesh.rotation.x=-Math.PI/2;
  mesh.position.y=.001;
  mesh.receiveShadow=true;
  return mesh;
}

export function createContactShadow(T) {
  const size=64, pixels=new Uint8Array(size*size*4);
  for(let y=0;y<size;y++) for(let x=0;x<size;x++){
    const r=Math.hypot((x+.5)/size*2-1,(y+.5)/size*2-1);
    const a=Math.max(0,1-r*r);
    const i=(y*size+x)*4;
    pixels[i]=5;pixels[i+1]=13;pixels[i+2]=18;pixels[i+3]=Math.round(255*a*a);
  }
  const texture=new T.DataTexture(pixels,size,size,T.RGBAFormat);
  texture.colorSpace=T.SRGBColorSpace;
  texture.magFilter=T.LinearFilter;texture.minFilter=T.LinearFilter;texture.needsUpdate=true;
  return texture;
}
