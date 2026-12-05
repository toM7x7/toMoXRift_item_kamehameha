# Build the 気功玉 (ki orb) + beam parts in a separate scene and export a GLB.
# Run inside Blender (MCP): exec(open(r'...\build_ki_orb.py',encoding='utf-8').read()); run()
# Everything is unit-sized; the item scales it in three.js. Meshes carry UVs that the
# item's shaders scroll (u along a ribbon/filament/beam, v across). Object names are the
# contract with src/ (orb_core, orb_shell, orb_flow_*, orb_filament_*, orb_wind, beam_body,
# beam_head, beam_shock, beam_flare). Animations: orb_idle (loop), orb_charge (scrub 0..1 s).
import bpy, bmesh, math, os
from mathutils import Vector, Matrix, Quaternion, Euler

SCENE = 'ki_orb'
FPS = 24
HERE = os.path.dirname(os.path.abspath(__file__)) if '__file__' in globals() else r'D:\personal_dev\XRift\items\ki-charge-orb\blender'
OUT_GLB = os.path.join(os.path.dirname(HERE), 'public', 'ki-orb.glb')
OUT_BLEND = os.path.join(HERE, 'ki_orb.blend')


def fresh_scene():
    old = bpy.data.scenes.get(SCENE)
    if old:
        for o in list(old.collection.all_objects):
            bpy.data.objects.remove(o, do_unlink=True)
        bpy.data.scenes.remove(old)
    for block in (bpy.data.meshes, bpy.data.materials, bpy.data.actions):
        for d in list(block):
            if d.users == 0 or d.name.startswith(('ki_', 'orb_', 'beam_')):
                if d.users == 0:
                    block.remove(d)
    sc = bpy.data.scenes.new(SCENE)
    sc.render.fps = FPS
    sc.frame_start, sc.frame_end = 0, 120
    return sc


def material(name, color, strength=4.0, alpha=1.0):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    em = nt.nodes.new('ShaderNodeEmission')
    em.inputs['Color'].default_value = (*color, 1)
    em.inputs['Strength'].default_value = strength
    if alpha < 1:
        tr = nt.nodes.new('ShaderNodeBsdfTransparent')
        mix = nt.nodes.new('ShaderNodeMixShader')
        mix.inputs['Fac'].default_value = alpha
        nt.links.new(tr.outputs[0], mix.inputs[1])
        nt.links.new(em.outputs[0], mix.inputs[2])
        nt.links.new(mix.outputs[0], out.inputs['Surface'])
        m.blend_method = 'BLEND' if hasattr(m, 'blend_method') else None
    else:
        nt.links.new(em.outputs[0], out.inputs['Surface'])
    m.use_backface_culling = False
    return m


def obj_from_bm(sc, name, bm, mat=None, parent=None):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.update()
    ob = bpy.data.objects.new(name, me)
    sc.collection.objects.link(ob)
    if mat:
        me.materials.append(mat)
    if parent:
        ob.parent = parent
    return ob


def uv_layer(bm):
    return bm.loops.layers.uv.verify()


def strip(bm, rows, closed=False):
    """rows: list of (left Vector, right Vector, u). Builds a quad strip with UV (u, 0/1)."""
    uv = uv_layer(bm)
    verts = [(bm.verts.new(l), bm.verts.new(r), u) for l, r, u in rows]
    n = len(verts)
    for i in range(n - (0 if closed else 1)):
        a, b = verts[i], verts[(i + 1) % n]
        f = bm.faces.new((a[0], b[0], b[1], a[1]))
        for loop, (uu, vv) in zip(f.loops, ((a[2], 0), (b[2], 0), (b[2], 1), (a[2], 1))):
            loop[uv].uv = (uu, vv)
    return verts


def tube(bm, points, radius_fn, sides=6):
    """Tube along points; UV u = along (0..1), v = around."""
    uv = uv_layer(bm)
    rings = []
    n = len(points)
    for i, p in enumerate(points):
        t = i / (n - 1)
        tan = (points[min(i + 1, n - 1)] - points[max(i - 1, 0)]).normalized()
        ref = Vector((0, 0, 1)) if abs(tan.z) < .9 else Vector((1, 0, 0))
        x = tan.cross(ref).normalized()
        y = tan.cross(x).normalized()
        r = radius_fn(t)
        rings.append([bm.verts.new(p + (x * math.cos(a) + y * math.sin(a)) * r) for a in [k / sides * 2 * math.pi for k in range(sides)]])
    for i in range(n - 1):
        for k in range(sides):
            a, b = rings[i][k], rings[i][(k + 1) % sides]
            c, d = rings[i + 1][(k + 1) % sides], rings[i + 1][k]
            f = bm.faces.new((a, b, c, d))
            for loop, (uu, vv) in zip(f.loops, ((i / (n - 1), k / sides), (i / (n - 1), (k + 1) / sides), ((i + 1) / (n - 1), (k + 1) / sides), ((i + 1) / (n - 1), k / sides))):
                loop[uv].uv = (uu, vv)


def build(sc):
    mats = {
        'core': material('orb_core_mat', (1, 1, 1), 12),
        'shell': material('orb_shell_mat', (.35, .9, 1), 3, .45),
        'flow': material('orb_flow_mat', (.55, .95, 1), 8),
        'fil': material('orb_filament_mat', (.85, 1, 1), 10),
        'wind': material('orb_wind_mat', (.4, .85, 1), 5, .7),
        'beam': material('beam_body_mat', (.4, .95, 1), 8, .8),
        'head': material('beam_head_mat', (.9, 1, 1), 12),
        'shock': material('beam_shock_mat', (.5, .9, 1), 6, .6),
        'flare': material('beam_flare_mat', (1, 1, 1), 14),
    }
    root = bpy.data.objects.new('ki_orb', None)
    sc.collection.objects.link(root)
    beam_root = bpy.data.objects.new('ki_beam', None)
    sc.collection.objects.link(beam_root)
    beam_root.location = (3.2, 0, 0)  # only for the preview layout; the item positions it

    # Core: smooth icosphere (white-hot, fresnel in the item).
    bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=3, radius=.42)
    core = obj_from_bm(sc, 'orb_core', bm, mats['core'], root)

    # Shell: UV sphere, seam-friendly UVs for scrolling noise.
    bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=48, v_segments=24, radius=1.0, calc_uvs=True)
    shell = obj_from_bm(sc, 'orb_shell', bm, mats['shell'], root)

    # Flow ribbons: five tilted, wobbling bands lying ON the sphere, open and tapered (u 0..1).
    flows = []
    for i, (tilt, yaw, span, wob, width, r) in enumerate([
            (28, 0, 300, .16, .085, 1.03), (-35, 70, 280, .12, .07, 1.05), (62, 140, 250, .2, .06, 1.02),
            (-12, 210, 320, .1, .05, 1.07), (75, 300, 230, .18, .055, 1.04)]):
        bm = bmesh.new()
        rot = Euler((math.radians(tilt), math.radians(yaw), 0)).to_matrix()
        rows, N = [], 96
        for k in range(N + 1):
            t = k / N
            th = math.radians(span) * t
            lat = wob * math.sin(t * math.pi * 3 + i)
            p = Vector((math.cos(th) * math.cos(lat), math.sin(lat), math.sin(th) * math.cos(lat))) * r
            p = rot @ p
            th2 = math.radians(span) * min(1, t + 1 / N)
            lat2 = wob * math.sin(min(1, t + 1 / N) * math.pi * 3 + i)
            p2 = rot @ (Vector((math.cos(th2) * math.cos(lat2), math.sin(lat2), math.sin(th2) * math.cos(lat2))) * r)
            tan = (p2 - p).normalized() if k < N else tan
            side = p.normalized().cross(tan).normalized()
            w = width * math.sin(math.pi * t) ** .6
            rows.append((p - side * w / 2, p + side * w / 2, t))
        strip(bm, rows)
        ob = obj_from_bm(sc, f'orb_flow_{i}', bm, mats['flow'], root)
        flows.append(ob)

    # Filaments: thin arcs that leave the surface and land again (u along).
    fil_parent = bpy.data.objects.new('orb_filaments', None); sc.collection.objects.link(fil_parent); fil_parent.parent = root
    import random
    rnd = random.Random(7)
    for i in range(9):
        a = Vector((rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(-1, 1))).normalized()
        b = (a + Vector((rnd.uniform(-.7, .7), rnd.uniform(-.7, .7), rnd.uniform(-.7, .7)))).normalized()
        mid = (a + b).normalized() * (1.0 + rnd.uniform(.25, .45))
        pts = []
        for k in range(25):
            t = k / 24
            p = (1 - t) ** 2 * a * 1.0 + 2 * (1 - t) * t * mid + t * t * b * 1.0
            pts.append(p)
        bm = bmesh.new()
        tube(bm, pts, lambda t: .014 * (.35 + .65 * math.sin(math.pi * t)), 5)
        obj_from_bm(sc, f'orb_filament_{i}', bm, mats['fil'], fil_parent)

    # Wind ring: three tapered blades around the equator (charge stage 2+).
    bm = bmesh.new()
    for j in range(3):
        rows = []
        for k in range(41):
            t = k / 40
            th = math.radians(j * 120 + 105 * t)
            r0, r1 = 1.38 + .05 * math.sin(t * math.pi), 1.52 + .12 * math.sin(t * math.pi)
            dy = .03 * math.sin(t * math.pi * 2)
            rows.append((Vector((math.cos(th) * r0, dy, math.sin(th) * r0)), Vector((math.cos(th) * r1, dy, math.sin(th) * r1)), t))
        strip(bm, rows)
    wind = obj_from_bm(sc, 'orb_wind', bm, mats['wind'], root)
    wind.rotation_euler = (math.radians(12), 0, math.radians(-8))

    # Beam body: open cylinder along +Z, length 1, radius 1 (u around, v along). Reused for the sheath.
    bm = bmesh.new(); uv = uv_layer(bm)
    S, L = 40, 48
    rings = [[bm.verts.new((math.cos(a) * 1, math.sin(a) * 1, z / L)) for a in [k / S * 2 * math.pi for k in range(S)]] for z in range(L + 1)]
    for z in range(L):
        for k in range(S):
            f = bm.faces.new((rings[z][k], rings[z][(k + 1) % S], rings[z + 1][(k + 1) % S], rings[z + 1][k]))
            for loop, (uu, vv) in zip(f.loops, ((k / S, z / L), ((k + 1) / S, z / L), ((k + 1) / S, (z + 1) / L), (k / S, (z + 1) / L))):
                loop[uv].uv = (uu, vv)
    obj_from_bm(sc, 'beam_body', bm, mats['beam'], beam_root)

    # Beam head: a bulb that leads the beam (front at +Z), UV sphere stretched forward.
    bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=32, v_segments=16, radius=1.0, calc_uvs=True)
    for v in bm.verts:
        v.co.z *= 1.55 if v.co.z > 0 else .8
    head = obj_from_bm(sc, 'beam_head', bm, mats['head'], beam_root)
    head.location = (0, 0, 1.0)

    # Shockwave ring: flat annulus in XY facing +Z (u around, v radial 0 inner → 1 outer).
    bm = bmesh.new()
    rows = [(Vector((math.cos(a) * .55, math.sin(a) * .55, 0)), Vector((math.cos(a) * 1.0, math.sin(a) * 1.0, 0)), k / 64) for k, a in enumerate([k / 64 * 2 * math.pi for k in range(64)])]
    strip(bm, rows, closed=True)
    obj_from_bm(sc, 'beam_shock', bm, mats['shock'], beam_root)

    # Muzzle flare: 14 spikes of varied length in XY (v radial), two layers rotated.
    bm = bmesh.new(); uv = uv_layer(bm)
    for k in range(14):
        a = k / 14 * 2 * math.pi + (.11 if k % 2 else 0)
        length = 1.0 if k % 2 == 0 else .62
        w = .09
        c = bm.verts.new((0, 0, 0))
        l = bm.verts.new((math.cos(a - w) * .25, math.sin(a - w) * .25, 0))
        tip = bm.verts.new((math.cos(a) * length, math.sin(a) * length, 0))
        r = bm.verts.new((math.cos(a + w) * .25, math.sin(a + w) * .25, 0))
        f = bm.faces.new((c, l, tip, r))
        for loop, val in zip(f.loops, ((0, 0), (0, .25), (.5, 1), (1, .25))):
            loop[uv].uv = val
    obj_from_bm(sc, 'beam_flare', bm, mats['flare'], beam_root)

    return root, core, shell, flows, fil_parent, wind


def key(ob, path, frame, value, index=-1):
    setattr(ob, path, value)
    ob.keyframe_insert(data_path=path, frame=frame, index=index)


def animate(sc, root, core, shell, flows, fil_parent, wind):
    """orb_idle: 5 s loop (120 f). orb_charge: 0..1 s scrub (24 f) of scales only."""
    def new_action(ob, name):
        ob.animation_data_create()
        act = bpy.data.actions.new(name)
        ob.animation_data.action = act
        return act

    tracks = {}

    def push(ob, act, track_name):
        ad = ob.animation_data
        tr = ad.nla_tracks.new(); tr.name = track_name
        strip_ = tr.strips.new(track_name, int(act.frame_range[0]), act)
        strip_.name = track_name
        ad.action = None

    # Idle: each ribbon spins about its own local axis at a different integer rate (seamless loop).
    for i, ob in enumerate(flows):
        ob.rotation_mode = 'QUATERNION'
        act = new_action(ob, f'orb_idle_{ob.name}')
        axis = Vector((math.sin(i * 1.3), 1, math.cos(i * 0.7))).normalized()
        turns = (1, -2, 1, -1, 2)[i]
        for f in range(0, 121, 10):
            ob.rotation_quaternion = Quaternion(axis, turns * 2 * math.pi * f / 120)
            ob.keyframe_insert('rotation_quaternion', frame=f)
        for fc in act.fcurves if hasattr(act, 'fcurves') else []:
            for kp in fc.keyframe_points: kp.interpolation = 'LINEAR'
        push(ob, act, 'orb_idle')
    # Filaments crawl slowly around the core; core breathes.
    fil_parent.rotation_mode = 'QUATERNION'
    act = new_action(fil_parent, 'orb_idle_filaments')
    for f in range(0, 121, 10):
        fil_parent.rotation_quaternion = Quaternion(Vector((.3, 1, .2)).normalized(), -2 * math.pi * f / 120)
        fil_parent.keyframe_insert('rotation_quaternion', frame=f)
    push(fil_parent, act, 'orb_idle')
    act = new_action(core, 'orb_idle_core')
    for f, s in ((0, 1), (30, 1.08), (60, .97), (90, 1.06), (120, 1)):
        core.scale = (s, s, s); core.keyframe_insert('scale', frame=f)
    push(core, act, 'orb_idle')
    act = new_action(wind, 'orb_idle_wind')
    wind.rotation_mode = 'XYZ'
    for f in range(0, 121, 10):
        wind.rotation_euler = (math.radians(12), -4 * 2 * math.pi * f / 120, math.radians(-8))
        wind.keyframe_insert('rotation_euler', frame=f)
    push(wind, act, 'orb_idle')

    # Charge (scrub): ribbons lift off the shell, the wind ring blooms in, the shell swells.
    def charge_track(ob, values, name):
        act = new_action(ob, f'orb_charge_{ob.name}')
        for f, s in values:
            ob.scale = s if isinstance(s, tuple) else (s, s, s)
            ob.keyframe_insert('scale', frame=f)
        push(ob, act, 'orb_charge')
    for i, ob in enumerate(flows):
        charge_track(ob, ((0, 1.0), (12, 1.05 + .01 * i), (24, 1.12 + .015 * i)), 'orb_charge')
    charge_track(wind, ((0, (0.001, 0.001, 0.001)), (8, (0.001, 0.001, 0.001)), (16, (.85, .85, .85)), (24, (1.05, 1.4, 1.05))), 'orb_charge')
    charge_track(shell, ((0, .96), (24, 1.08)), 'orb_charge')
    charge_track(fil_parent, ((0, .85), (24, 1.2)), 'orb_charge')


def export(sc):
    os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
    win = bpy.context.window
    prev = win.scene
    win.scene = sc
    try:
        for ob in bpy.context.view_layer.objects:
            ob.select_set(True)
        bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format='GLB', use_active_scene=True, export_animation_mode='NLA_TRACKS',
                                  export_apply=True, export_yup=True, export_texcoords=True, export_normals=True,
                                  export_materials='EXPORT', export_cameras=False, export_lights=False, export_extras=False)
    finally:
        win.scene = prev
    return OUT_GLB


def fresnel_shell(mat, color, power=2.2, strength=3.0):
    """Preview-only: the shell glows at its rim and stays see-through in the middle."""
    nt = mat.node_tree; nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    lw = nt.nodes.new('ShaderNodeLayerWeight'); lw.inputs['Blend'].default_value = .35
    pw = nt.nodes.new('ShaderNodeMath'); pw.operation = 'POWER'; pw.inputs[1].default_value = power
    em = nt.nodes.new('ShaderNodeEmission'); em.inputs['Color'].default_value = (*color, 1); em.inputs['Strength'].default_value = strength
    tr = nt.nodes.new('ShaderNodeBsdfTransparent'); mix = nt.nodes.new('ShaderNodeMixShader')
    nt.links.new(lw.outputs['Facing'], pw.inputs[0]); nt.links.new(pw.outputs[0], mix.inputs['Fac'])
    nt.links.new(tr.outputs[0], mix.inputs[1]); nt.links.new(em.outputs[0], mix.inputs[2]); nt.links.new(mix.outputs[0], out.inputs['Surface'])


def preview(sc, path, frame=60, charge_frame=None):
    """Eevee still with glare for the user's review (not shipped; the item uses its own shaders)."""
    win = bpy.context.window
    prev = win.scene
    win.scene = sc
    try:
        fresnel_shell(bpy.data.materials['orb_shell_mat'], (.25, .75, 1), 2.0, 2.5)
        fresnel_shell(bpy.data.materials['orb_wind_mat'], (.35, .8, 1), 1.0, 2.0)
        for name, s in (('orb_core_mat', 6), ('orb_flow_mat', 3.5), ('orb_filament_mat', 5)):
            n = next(n for n in bpy.data.materials[name].node_tree.nodes if n.type == 'EMISSION'); n.inputs['Strength'].default_value = s
        cam = sc.objects.get('ki_cam')
        if not cam:
            cam_data = bpy.data.cameras.new('ki_cam'); cam = bpy.data.objects.new('ki_cam', cam_data); sc.collection.objects.link(cam)
        cam.location = (0, .9, 6.2); cam.rotation_euler = Euler((math.radians(-8), 0, 0)); cam.data.lens = 50
        sc.camera = cam
        sc.objects['ki_beam'].hide_render = True
        for o in sc.objects['ki_beam'].children: o.hide_render = True
        world = bpy.data.worlds.get('ki_world') or bpy.data.worlds.new('ki_world'); world.use_nodes = True
        bg = next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND')
        bg.inputs['Color'].default_value = (.004, .007, .02, 1); bg.inputs['Strength'].default_value = 1; sc.world = world
        sc.render.engine = 'BLENDER_EEVEE'; sc.render.resolution_x, sc.render.resolution_y = 960, 960
        sc.render.film_transparent = False
        sc.view_settings.view_transform = 'AgX'
        sc.use_nodes = True
        ct = sc.node_tree if hasattr(sc, 'node_tree') and sc.node_tree else None
        if ct is None and hasattr(sc, 'compositing_node_group'):
            g = bpy.data.node_groups.get('ki_comp') or bpy.data.node_groups.new('ki_comp', 'CompositorNodeTree'); sc.compositing_node_group = g; ct = g
        if ct is not None:
            ct.nodes.clear()
            rl = ct.nodes.new('CompositorNodeRLayers')
            gl = ct.nodes.new('CompositorNodeGlare')
            for attr, val in (('glare_type', 'FOG_GLOW'), ('quality', 'HIGH'), ('size', 8), ('threshold', .6), ('mix', .2)):
                if hasattr(gl, attr):
                    try: setattr(gl, attr, val)
                    except Exception: pass
            for name, val in (('Threshold', .6), ('Size', .6), ('Strength', .9)):
                if name in gl.inputs:
                    try: gl.inputs[name].default_value = val
                    except Exception: pass
            outn = ct.nodes.new('CompositorNodeComposite') if hasattr(bpy.types, 'CompositorNodeComposite') else ct.nodes.new('NodeGroupOutput')
            if outn.bl_idname == 'NodeGroupOutput':
                ct.interface.new_socket('Image', in_out='OUTPUT', socket_type='NodeSocketColor')
            ct.links.new(rl.outputs['Image'], gl.inputs['Image'])
            ct.links.new(gl.outputs['Image'], outn.inputs[0])
        shots = []
        for f, suffix in ((frame, ''), (charge_frame, '_charged')):
            if f is None: continue
            # Charge preview: drive the charge strips to their end by evaluating the NLA at that frame.
            sc.frame_set(f)
            p = path.replace('.png', suffix + '.png'); sc.render.filepath = p
            bpy.ops.render.render(write_still=True, scene=sc.name); shots.append(p)
    finally:
        win.scene = prev
    return shots


def run(do_export=True, do_preview=True, preview_path=None):
    sc = fresh_scene()
    parts = build(sc)
    animate(sc, *parts)
    out = {}
    if do_export:
        out['glb'] = export(sc)
    if do_preview:
        out['preview'] = preview(sc, preview_path or os.path.join(HERE, 'preview_ki_orb.png'), frame=0, charge_frame=24)
    try:
        bpy.data.libraries.write(OUT_BLEND, {sc}, fake_user=True, compress=True)
        out['blend'] = OUT_BLEND
    except Exception as e:
        out['blend_error'] = str(e)
    out['objects'] = sorted(o.name for o in sc.objects)
    return out
