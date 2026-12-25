"""Short names for building Cycles materials, shared by the press and the workshop."""

import bpy


class Nodes:
    """Short names for the shader nodes used below."""

    def __init__(self, name, rough, metal=0.0):
        self.mat = bpy.data.materials.new(name)
        self.mat.use_nodes = True
        self.tree = self.mat.node_tree
        self.shader = self.tree.nodes["Principled BSDF"]
        self.shader.inputs["Roughness"].default_value = rough
        self.shader.inputs["Metallic"].default_value = metal
        self.at = self.tree.nodes.new("ShaderNodeTexCoord").outputs["Object"]

    def add(self, kind, inputs=None, **props):
        node = self.tree.nodes.new("ShaderNode" + kind)
        for key, value in props.items():
            setattr(node, key, value)
        for key, value in (inputs or {}).items():
            self.set(node.inputs[key], value)
        return node

    def set(self, socket, value):
        if isinstance(value, bpy.types.NodeSocket):
            self.tree.links.new(value, socket)
        else:
            socket.default_value = value

    def noise(self, scale, detail=4, stretch=(1, 1, 1), rough=0.55):
        at = self.add("VectorMath", {0: self.at, 1: stretch}, operation="MULTIPLY").outputs[0]
        return self.add("TexNoise", {"Vector": at, "Scale": scale, "Detail": detail, "Roughness": rough}).outputs[0]

    def math(self, op, a, b=0.0, c=0.0):
        return self.add("Math", {0: a, 1: b, 2: c}, operation=op).outputs[0]

    def step(self, a, b, x):
        return self.add("MapRange", {"Value": x, "From Min": a, "From Max": b}, interpolation_type="SMOOTHSTEP").outputs[0]

    def mix(self, a, b, amount):
        a, b = [(*v, 1) if isinstance(v, tuple) else v for v in (a, b)]
        return self.add("Mix", {0: amount, 6: a, 7: b}, data_type="RGBA").outputs[2]

    def edges(self, size):
        """How close a point is to an outside corner."""
        ao = self.add("AmbientOcclusion", {"Distance": size}, inside=True, only_local=True, samples=6)
        return self.math("SUBTRACT", 1, ao.outputs["AO"])

    def corners(self, size):
        """How far a point is tucked between parts."""
        ao = self.add("AmbientOcclusion", {"Distance": size}, samples=6)
        return self.math("SUBTRACT", 1, ao.outputs["AO"])

    def done(self, color, rough=None, metal=None, height=None, depth=0.002):
        self.set(self.shader.inputs["Base Color"], color if isinstance(color, bpy.types.NodeSocket) else (*color, 1))
        if rough is not None:
            self.set(self.shader.inputs["Roughness"], rough)
        if metal is not None:
            self.set(self.shader.inputs["Metallic"], metal)
        if height is not None:
            bump = self.add("Bump", {"Height": height, "Distance": depth, "Strength": 1.0})
            self.set(self.shader.inputs["Normal"], bump.outputs[0])
        return self.mat
