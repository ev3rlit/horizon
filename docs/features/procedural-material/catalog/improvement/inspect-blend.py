"""Run with Blender --background --factory-startup --disable-autoexec. No rendering or scene scripts."""
import hashlib
import json
import pathlib
import sys
import bpy

root, *ids = sys.argv[sys.argv.index('--')+1:]
root = pathlib.Path(root).resolve()
dest = root / 'authoring'
dest.mkdir(exist_ok=True)
def vec(value):
    return [round(x,9) for x in value]
def input_value(sock):
    if sock.is_linked:
        node = sock.links[0].from_node
        if node.type == 'TEX_IMAGE' and node.image:
            return {'image':node.image.filepath, 'space':node.image.colorspace_settings.name}
        return {'node':node.type, 'out':sock.links[0].from_socket.name}
    v = getattr(sock,'default_value',None)
    return round(v,9) if isinstance(v,float) else vec(v) if v is not None else None
def inspect(obj):
    m = obj.matrix_world
    data = obj.data
    layer = data.uv_layers.active
    faces = []
    if len(data.polygons)<=4 and layer:
        for face in data.polygons:
            faces.append([{'point':vec(m@data.vertices[data.loops[i].vertex_index].co),'uv':vec(layer.data[i].uv)} for i in face.loop_indices])
    normal_scale = round((m.to_3x3() @ data.polygons[0].normal).length,9) if len(data.polygons)==1 else None
    return {'name':obj.name,'normalScale':normal_scale,'bounds':vec(obj.dimensions),'scale':vec(m.to_scale()),'faces':faces,'materials':[s.material.name if s.material else None for s in obj.material_slots]}
def read(path, asset):
    bpy.ops.wm.open_mainfile(filepath=str(path),load_ui=False,use_scripts=False)
    scene = bpy.context.scene
    result = {'id':asset,'meters':scene.unit_settings.scale_length,'objects':[inspect(o) for o in scene.objects if o.type=='MESH'],'nodes':[]}
    for mat in bpy.data.materials:
        if not mat.node_tree: continue
        for node in mat.node_tree.nodes:
            keys = {'DISPLACEMENT':['Height','Midlevel','Scale'],'NORMAL_MAP':['Strength','Color'],'MAPPING':['Location','Rotation','Scale'],'BSDF_PRINCIPLED':['Base Color','Metallic','Roughness','Normal','Alpha'],'OUTPUT_MATERIAL':['Surface','Displacement'],'TEX_IMAGE':['Vector']}.get(node.type)
            if keys is None: continue
            data = {'type':node.type,'material':mat.name,**{s:input_value(node.inputs[s]) for s in keys if s in node.inputs}}
            if node.type in ('DISPLACEMENT','NORMAL_MAP'): data['space']=node.space
            if node.type=='TEX_IMAGE' and node.image: data.update(image=node.image.filepath,encoding=node.image.colorspace_settings.name,projection=node.projection)
            result['nodes'].append(data)
    return result

files=sorted((root/'reference').glob('*/blend.blend'))
for i,path in enumerate(files):
    asset = path.parent.name
    if ids and asset not in ids: continue
    pin=json.loads((path.parent/'files.json').read_text())['blend']['1k']['blend']
    data=path.read_bytes()
    if hashlib.md5(data).hexdigest()!=pin['md5'] or len(data)!=pin['size']: raise ValueError(asset)
    fingerprint=hashlib.sha256(data).hexdigest()
    file=dest/(asset+'.json')
    if file.exists():
        record = json.loads(file.read_text())
        if record.get('sha256')==fingerprint and all('normalScale' in o for o in record['objects']): continue
    result=read(path,asset)
    result.update(sha256=fingerprint,url=pin['url'],blender=bpy.app.version_string)
    file.write_text(json.dumps(result,sort_keys=True,separators=(',',':'))+'\n')
    if i%50==0: print('Read',i,asset,flush=True)
