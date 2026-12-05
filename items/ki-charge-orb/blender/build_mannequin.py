# Original wooden drawing-mannequin avatar (skinned, T-pose) for dev captures and the thumbnail.
# Humanoid bone names (hips … toes, 15 finger joints per hand) so the pose bridge reads it like a
# VRM. Each body part is a smooth rigid piece weighted to one bone, like an artist's mannequin.
# Blender Z-up, front = +Y (exports facing -Z in glTF, like VRM 0.x). Not shipped with the item.
import bpy, bmesh, math, os
from mathutils import Vector, Matrix

SCENE = 'ki_mannequin'
HERE = r'D:\personal_dev\XRift\items\ki-charge-orb\blender'
OUT = os.path.join(os.path.dirname(HERE), 'dev-assets', 'mannequin.glb')

J = {  # joint positions (m), left = -X when facing +Y
    'hips': (0, 0, .95), 'spine': (0, 0, 1.05), 'chest': (0, 0, 1.18), 'upperChest': (0, 0, 1.30), 'neck': (0, 0, 1.42), 'head': (0, 0, 1.51), 'headTop': (0, .01, 1.72),
}
for side, sx in (('left', -1), ('right', 1)):
    J[side + 'Shoulder'] = (sx * .03, -.01, 1.375); J[side + 'UpperArm'] = (sx * .17, -.01, 1.375)
    J[side + 'LowerArm'] = (sx * .45, -.01, 1.375); J[side + 'Hand'] = (sx * .70, -.01, 1.375); J[side + 'HandEnd'] = (sx * .79, -.01, 1.375)
    J[side + 'UpperLeg'] = (sx * .09, 0, .89); J[side + 'LowerLeg'] = (sx * .09, .01, .47); J[side + 'Foot'] = (sx * .09, 0, .07); J[side + 'Toes'] = (sx * .09, .12, .02); J[side + 'ToesEnd'] = (sx * .09, .19, .02)
    for name, root, lens, d in (('Thumb', (.022, .03, -.012), (.034, .03, .026), (.62, .78, -.1)), ('Index', (.088, .028, 0), (.04, .025, .02), (1, .04, 0)),
                                ('Middle', (.092, .008, 0), (.045, .028, .022), (1, 0, 0)), ('Ring', (.088, -.012, 0), (.042, .026, .02), (1, -.04, 0)), ('Little', (.08, -.031, -.002), (.032, .021, .018), (1, -.1, 0))):
        p = Vector(J[side + 'Hand']) + Vector((sx * root[0], root[1], root[2]))
        dv = Vector((sx * d[0], d[1], d[2])).normalized()
        for i, seg in enumerate(('Proximal', 'Intermediate', 'Distal', 'Tip')):
            J[side + name + seg] = tuple(p)
            if i < 3:
                p = p + dv * lens[i]
PARENT = {'spine': 'hips', 'chest': 'spine', 'upperChest': 'chest', 'neck': 'upperChest', 'head': 'neck'}
for s in ('left', 'right'):
    PARENT.update({s + 'Shoulder': 'upperChest', s + 'UpperArm': s + 'Shoulder', s + 'LowerArm': s + 'UpperArm', s + 'Hand': s + 'LowerArm',
                   s + 'UpperLeg': 'hips', s + 'LowerLeg': s + 'UpperLeg', s + 'Foot': s + 'LowerLeg', s + 'Toes': s + 'Foot'})
    for n in ('Thumb', 'Index', 'Middle', 'Ring', 'Little'):
        PARENT[s + n + 'Proximal'] = s + 'Hand'; PARENT[s + n + 'Intermediate'] = s + n + 'Proximal'; PARENT[s + n + 'Distal'] = s + n + 'Intermediate'
TAIL = {'hips': 'spine', 'spine': 'chest', 'chest': 'upperChest', 'upperChest': 'neck', 'neck': 'head', 'head': 'headTop'}
for s in ('left', 'right'):
    TAIL.update({s + 'Shoulder': s + 'UpperArm', s + 'UpperArm': s + 'LowerArm', s + 'LowerArm': s + 'Hand', s + 'Hand': s + 'HandEnd', s + 'UpperLeg': s + 'LowerLeg', s + 'LowerLeg': s + 'Foot', s + 'Foot': s + 'Toes', s + 'Toes': s + 'ToesEnd'})
    for n in ('Thumb', 'Index', 'Middle', 'Ring', 'Little'):
        TAIL[s + n + 'Proximal'] = s + n + 'Intermediate'; TAIL[s + n + 'Intermediate'] = s + n + 'Distal'; TAIL[s + n + 'Distal'] = s + n + 'Tip'


def ellipsoid(bm, center, axis, length, r1, r2, group, groups, segs=16, rings=10, taper=1.0):
    """Capsule-ish ellipsoid between two points; r1 across (x), r2 across (y). Weighted to `group`."""
    axis = Vector(axis).normalized()
    up = Vector((0, 0, 1)) if abs(axis.z) < .9 else Vector((0, 1, 0))
    x = axis.cross(up).normalized(); y = axis.cross(x).normalized()
    deform = bm.verts.layers.deform.verify()
    ring_verts = []
    for i in range(rings + 1):
        t = i / rings; a = math.pi * t
        z = -math.cos(a) * length / 2
        s = math.sin(a) * (taper + (1 - taper) * t if taper != 1 else 1)
        ring = []
        for k in range(segs):
            b = k / segs * 2 * math.pi
            p = Vector(center) + axis * z + x * (math.cos(b) * r1 * s) + y * (math.sin(b) * r2 * s)
            v = bm.verts.new(p); v[deform][groups[group]] = 1.0; ring.append(v)
        ring_verts.append(ring)
    for i in range(rings):
        for k in range(segs):
            bm.faces.new((ring_verts[i][k], ring_verts[i][(k + 1) % segs], ring_verts[i + 1][(k + 1) % segs], ring_verts[i + 1][k]))


def build():
    old = bpy.data.scenes.get(SCENE)
    if old:
        for o in list(old.collection.all_objects): bpy.data.objects.remove(o, do_unlink=True)
        bpy.data.scenes.remove(old)
    sc = bpy.data.scenes.new(SCENE)
    arm_data = bpy.data.armatures.new('mannequin_rig'); arm = bpy.data.objects.new('mannequin_rig', arm_data); sc.collection.objects.link(arm)
    win = bpy.context.window; prev = win.scene; win.scene = sc
    try:
        bpy.context.view_layer.objects.active = arm; arm.select_set(True)
        bpy.ops.object.mode_set(mode='EDIT')
        eb = {}
        for name, tail in TAIL.items():
            b = arm_data.edit_bones.new(name); b.head = Vector(J[name]); b.tail = Vector(J[tail])
            if (b.tail - b.head).length < 1e-4: b.tail = b.head + Vector((0, 0, .02))
            b.roll = 0; eb[name] = b
        for name, parent in PARENT.items():
            eb[name].parent = eb[parent]; eb[name].use_connect = False
        bpy.ops.object.mode_set(mode='OBJECT')
    finally:
        win.scene = prev
    # Body pieces.
    me = bpy.data.meshes.new('mannequin'); body = bpy.data.objects.new('mannequin', me); sc.collection.objects.link(body)
    groups = {}
    for name in TAIL: groups[name] = len(groups); body.vertex_groups.new(name=name)
    bm = bmesh.new()
    P = lambda n: Vector(J[n])
    def seg(a, b, r1, r2, group, extra=0, taper=1.0, segs=16):
        c = (P(a) + P(b)) / 2; ax = P(b) - P(a); ellipsoid(bm, c, ax, ax.length + extra, r1, r2, group, groups, segs=segs, taper=taper)
    def ball(center, r, group):
        ellipsoid(bm, center, (0, 0, 1), 2 * r, r, r, group, groups, segs=12, rings=8)
    seg('hips', 'spine', .15, .10, 'hips', .16)                      # pelvis
    seg('spine', 'chest', .125, .085, 'spine', .08)
    seg('chest', 'upperChest', .15, .095, 'chest', .08)
    seg('upperChest', 'neck', .17, .10, 'upperChest', .06, taper=.85)
    seg('neck', 'head', .045, .045, 'neck', .04)
    ellipsoid(bm, P('head') + Vector((0, .012, .1)), (0, .15, 1), .24, .085, .1, 'head', groups, segs=20, rings=14)  # head egg
    for s in ('left', 'right'):
        seg(s + 'Shoulder', s + 'UpperArm', .05, .045, s + 'Shoulder', .02)
        ball(P(s + 'UpperArm'), .05, s + 'UpperArm')
        seg(s + 'UpperArm', s + 'LowerArm', .048, .05, s + 'UpperArm', -.02, taper=.85)
        ball(P(s + 'LowerArm'), .038, s + 'LowerArm')
        seg(s + 'LowerArm', s + 'Hand', .04, .035, s + 'LowerArm', -.02, taper=.8)
        ball(P(s + 'Hand'), .027, s + 'Hand')
        ellipsoid(bm, P(s + 'Hand') + (P(s + 'HandEnd') - P(s + 'Hand')) * .5, P(s + 'HandEnd') - P(s + 'Hand'), .095, .043, .014, s + 'Hand', groups, segs=14, rings=8)  # palm: wide (y) flat (z)
        for n in ('Thumb', 'Index', 'Middle', 'Ring', 'Little'):
            for a, b in ((n + 'Proximal', n + 'Intermediate'), (n + 'Intermediate', n + 'Distal'), (n + 'Distal', n + 'Tip')):
                rr = .0095 if n != 'Thumb' else .011
                seg(s + a, s + b, rr, rr, s + a, .008, segs=8)
        ball(P(s + 'UpperLeg'), .07, s + 'UpperLeg')
        seg(s + 'UpperLeg', s + 'LowerLeg', .075, .08, s + 'UpperLeg', -.03, taper=.8)
        ball(P(s + 'LowerLeg'), .05, s + 'LowerLeg')
        seg(s + 'LowerLeg', s + 'Foot', .055, .06, s + 'LowerLeg', -.02, taper=.75)
        ball(P(s + 'Foot'), .04, s + 'Foot')
        ellipsoid(bm, P(s + 'Foot') + Vector((0, .04, -.035)), (0, 1, -.15), .17, .045, .035, s + 'Foot', groups, segs=14, rings=8)
        ellipsoid(bm, P(s + 'Toes') + Vector((0, .035, 0)), (0, 1, 0), .08, .042, .022, s + 'Toes', groups, segs=12, rings=6)
    bm.to_mesh(me); bm.free()
    for p in me.polygons: p.use_smooth = True
    mat = bpy.data.materials.get('mannequin_wood') or bpy.data.materials.new('mannequin_wood'); mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = (.74, .69, .62, 1); bsdf.inputs['Roughness'].default_value = .62
    me.materials.append(mat)
    body.parent = arm
    mod = body.modifiers.new('Armature', 'ARMATURE'); mod.object = arm
    return sc, arm, body


def export(sc):
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    win = bpy.context.window; prev = win.scene; win.scene = sc
    try:
        bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_active_scene=True, export_skins=True, export_animations=False, export_yup=True, export_cameras=False, export_lights=False)
    finally:
        win.scene = prev
    return OUT


def run():
    sc, arm, body = build()
    out = export(sc)
    return {'glb': out, 'bones': len(arm.data.bones), 'verts': len(body.data.vertices)}
