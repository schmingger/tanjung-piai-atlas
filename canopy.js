/* Illustrative crown geometry, authored for this atlas. WebGL 2 instancing. */
export function createCanopyLayer(map, points, settings) {
  // A stable, spatially distributed prefix provides zoom-dependent detail.
  points = points.map((point, index) => ({point, rank: Math.imul(index + 1, 2654435761) >>> 0}))
    .sort((a, b) => a.rank - b.rank).map(entry => entry.point);
  const origin = maplibregl.MercatorCoordinate.fromLngLat([103.49, 1.30]);
  const unit = origin.meterInMercatorCoordinateUnits();
  const centers = points.map((point, index) => {
    const projected = maplibregl.MercatorCoordinate.fromLngLat(point.slice(0, 2));
    const variation = ((index * 16807 + 17) % 997) / 997;
    return [(projected.x - origin.x) / unit, (projected.y - origin.y) / unit, 17 + variation * 7, 0.8 + variation * 0.4];
  });
  let gl;
  let program;
  let vao;
  let indexCount;
  let uniforms;
  let buffers;
  let canopyPositions;
  let previousGround;
  let groundDirty = true;

  function invalidateGround(event) {
    if (!event.sourceId || event.sourceId === 'elevation') groundDirty = true;
  }

  function updateGround() {
    if (!gl || !canopyPositions || !groundDirty || !settings.enabled) return;
    groundDirty = false;
    const data = new Float32Array(points.length * 4);
    const elevations = new Map();
    const terrainEnabled = Boolean(map.getTerrain());
    for (let index = 0; index < points.length; index++) {
      const key = `${Math.floor(centers[index][0] / 100)},${Math.floor(centers[index][1] / 100)}`;
      if (!elevations.has(key)) elevations.set(key, terrainEnabled ? map.queryTerrainElevation(points[index].slice(0, 2)) || 0 : 0);
      const elevation = elevations.get(key);
      data.set([centers[index][0], centers[index][1], Math.max(0, elevation || 0), centers[index][3]], index * 4);
    }
    if (previousGround && data.every((value, index) => value === previousGround[index])) return;
    previousGround = data;
    gl.bindBuffer(gl.ARRAY_BUFFER, canopyPositions);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    map.triggerRepaint();
  }

  return {
    id: 'illustrative-canopy', type: 'custom', renderingMode: '3d',
    onAdd(_map, context) {
      gl = context;
      const vertexSource = `#version 300 es
        precision highp float;
        layout(location=0) in vec3 position;
        layout(location=1) in vec4 instance;
        layout(location=2) in float radius;
        layout(location=3) in float changeClass;
        uniform mat4 matrix;
        uniform float height;
        uniform float spread;
        uniform float epoch;
        out vec3 normal;
        out float variation;
        void main() {
          float presence = changeClass == 2.0 ? epoch : changeClass == 3.0 ? 1.0 - epoch : 1.0;
          float crownHeight = height * instance.w * presence;
          float width = radius * spread * sqrt(presence);
          float z = (position.z + 1.0) * crownHeight * 0.5;
          gl_Position = matrix * vec4(instance.xy + position.xy * width, instance.z + z, 1.0);
          if (presence < 0.001) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          normal = normalize(vec3(position.xy, position.z * 1.2));
          variation = instance.w;
        }`;
      const fragmentSource = `#version 300 es
        precision highp float;
        in vec3 normal;
        in float variation;
        out vec4 color;
        void main() {
          float light = 0.32 + 0.68 * max(0.0, dot(normalize(normal), normalize(vec3(-0.5,-0.8,1.3))));
          vec3 base = mix(vec3(0.16,0.31,0.15), vec3(0.39,0.53,0.23), (variation-0.8)/0.4);
          color = vec4(base * light, 1.0);
        }`;
      const compile = (type, source) => {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source); gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
        return shader;
      };
      program = gl.createProgram();
      const vertex = compile(gl.VERTEX_SHADER, vertexSource);
      const fragment = compile(gl.FRAGMENT_SHADER, fragmentSource);
      gl.attachShader(program, vertex); gl.attachShader(program, fragment); gl.linkProgram(program);
      gl.deleteShader(vertex); gl.deleteShader(fragment);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
      uniforms = Object.fromEntries(['matrix', 'height', 'spread', 'epoch'].map(name => [name, gl.getUniformLocation(program, name)]));
      const vertices = [], indices = [];
      const segments = 6, rings = 4;
      for (let ring = 0; ring <= rings; ring++) {
        const latitude = Math.PI * ring / rings;
        for (let segment = 0; segment <= segments; segment++) {
          const longitude = Math.PI * 2 * segment / segments;
          vertices.push(Math.sin(latitude) * Math.cos(longitude), Math.sin(latitude) * Math.sin(longitude), Math.cos(latitude));
        }
      }
      for (let ring = 0; ring < rings; ring++) {
        for (let segment = 0; segment < segments; segment++) {
          const a = ring * (segments + 1) + segment, b = a + segments + 1;
          indices.push(a, b, a + 1, b, b + 1, a + 1);
        }
      }
      vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      const attribute = (location, size, data, divisor) => {
        const buffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(location); gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
        gl.vertexAttribDivisor(location, divisor);
        return buffer;
      };
      buffers = [attribute(0, 3, new Float32Array(vertices), 0)];
      canopyPositions = attribute(1, 4, new Float32Array(points.length * 4), 1);
      buffers.push(canopyPositions, attribute(2, 1, new Float32Array(centers.map(center => center[2])), 1));
      buffers.push(attribute(3, 1, new Float32Array(points.map(point => point[2])), 1));
      const indexBuffer = gl.createBuffer(); buffers.push(indexBuffer);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
      indexCount = indices.length;
      gl.bindVertexArray(null);
      updateGround();
      map.on('idle', updateGround);
      map.on('sourcedata', invalidateGround);
      map.on('terrain', invalidateGround);
    },
    render(context, args) {
      if (!settings.enabled || !program) return;
      const projection = args.defaultProjectionData.mainMatrix;
      const model = [unit,0,0,0, 0,unit,0,0, 0,0,unit,0, origin.x,origin.y,0,1];
      const matrix = new Float32Array(16);
      for (let column = 0; column < 4; column++) {
        for (let row = 0; row < 4; row++) {
          for (let i = 0; i < 4; i++) matrix[column * 4 + row] += projection[i * 4 + row] * model[column * 4 + i];
        }
      }
      context.useProgram(program); context.bindVertexArray(vao);
      context.enable(context.DEPTH_TEST); context.depthFunc(context.LEQUAL); context.depthMask(true);
      context.disable(context.CULL_FACE); context.disable(context.BLEND);
      context.uniformMatrix4fv(uniforms.matrix, false, matrix);
      context.uniform1f(uniforms.height, settings.height);
      context.uniform1f(uniforms.epoch, settings.epoch);
      const zoom = map.getZoom();
      const detailStep = zoom < 13.5 ? 3 : zoom < 15 ? 2 : 1;
      context.uniform1f(uniforms.spread, Math.sqrt(detailStep));
      context.drawElementsInstanced(context.TRIANGLES, indexCount, context.UNSIGNED_SHORT, 0, Math.ceil(points.length / detailStep));
      context.bindVertexArray(null);
    },
    onRemove() {
      map.off('idle', updateGround);
      map.off('sourcedata', invalidateGround);
      map.off('terrain', invalidateGround);
      buffers?.forEach(buffer => gl.deleteBuffer(buffer));
      if (vao) gl.deleteVertexArray(vao);
      if (program) gl.deleteProgram(program);
    },
  };
}
