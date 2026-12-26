from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import math
root=Path(__file__).resolve().parents[1]
vertices=[(0,0,0),(10,0,0),(0,10,0),(0,0,10)]; faces=[(0,2,1),(0,1,3),(0,3,2),(1,2,3)]
v=''.join(f'<vertex x="{x}" y="{y}" z="{z}"/>' for x,y,z in vertices); t=''.join(f'<triangle v1="{a}" v2="{b}" v3="{c}"/>' for a,b,c in faces)
model=f'<model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" unit="millimeter"><resources><object id="1" name="Tetrahedron"><mesh><vertices>{v}</vertices><triangles>{t}</triangles></mesh></object></resources><build><item objectid="1"/></build></model>'
p=root/'viewer/plugins/print-3d/examples'
with ZipFile(p/'tetra.3mf','w',ZIP_DEFLATED) as z:
 z.writestr('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" Target="/3D/model.model"/></Relationships>')
 z.writestr('3D/model.model',model)
 z.writestr('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>')
v=''.join(f'<vertex><coordinates><x>{x}</x><y>{y}</y><z>{z}</z></coordinates></vertex>' for x,y,z in vertices); t=''.join(f'<triangle><v1>{a}</v1><v2>{b}</v2><v3>{c}</v3></triangle>' for a,b,c in faces)
(p/'tetra.amf').write_text(f'<amf unit="millimeter"><object id="1"><mesh><vertices>{v}</vertices><volume>{t}</volume></mesh></object></amf>')
p=root/'viewer/plugins/point-cloud/examples'; points=''.join(f'{math.cos(i/20):.5f} {math.sin(i/20):.5f} {i/1000:.5f}\n' for i in range(5000)); (p/'helix.xyz').write_text(points);(p/'helix.pcd').write_text('VERSION .7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nCOUNT 1 1 1\nWIDTH 5000\nHEIGHT 1\nPOINTS 5000\nDATA ascii\n'+points)

# Authored LAS 1.2 format-0 helix with survey-sized offsets.
import struct
b=bytearray(227+5000*20);b[:4]=b'LASF';b[24:26]=bytes([1,2])
struct.pack_into('<HI',b,94,227,227);struct.pack_into('<H',b,105,20);struct.pack_into('<I',b,107,5000)
for axis in range(3):
 struct.pack_into('<d',b,131+8*axis,.00001);struct.pack_into('<d',b,155+8*axis,[500000,4000000,100][axis])
for i in range(5000):struct.pack_into('<iii',b,227+i*20,round(math.cos(i/20)*100000),round(math.sin(i/20)*100000),i*100)
(p/'helix.las').write_bytes(b)

# Authored binary & binary_compressed PCD fixtures with RGB and intensity.
def lzf_compress(data: bytes) -> bytes:
    out = bytearray()
    n = len(data)
    htab = {}
    i = 0
    lit = bytearray()
    def flush_lit():
        nonlocal lit
        pos = 0
        while pos < len(lit):
            chunk = lit[pos:pos+32]
            out.append(len(chunk) - 1)
            out.extend(chunk)
            pos += len(chunk)
        lit = bytearray()
    while i < n:
        if i + 2 < n:
            key = data[i:i+3]
            ref = htab.get(key)
            htab[key] = i
            if ref is not None and 0 < i - ref <= 8192:
                off = i - ref - 1
                max_len = min(264, n - i)
                match_len = 0
                while match_len < max_len and data[ref + match_len] == data[i + match_len]:
                    match_len += 1
                if match_len >= 3:
                    flush_lit()
                    length = match_len - 2
                    if length < 7:
                        out.append((length << 5) | (off >> 8))
                    else:
                        out.append((7 << 5) | (off >> 8))
                        out.append(length - 7)
                    out.append(off & 0xff)
                    i += match_len
                    continue
        lit.append(data[i])
        i += 1
    flush_lit()
    return bytes(out)

pcd_n = 2000
bin_header = (
    'VERSION .7\nFIELDS x y z rgb intensity\nSIZE 4 4 4 4 4\nTYPE F F F U F\n'
    f'COUNT 1 1 1 1 1\nWIDTH {pcd_n}\nHEIGHT 1\nVIEWPOINT 0 0 0 1 0 0 0\nPOINTS {pcd_n}\nDATA binary\n'
).encode('ascii')
bin_body = bytearray(pcd_n * 20)
xs, ys, zs, rgbs, ints = bytearray(pcd_n*4), bytearray(pcd_n*4), bytearray(pcd_n*4), bytearray(pcd_n*4), bytearray(pcd_n*4)
for i in range(pcd_n):
    t = i / (pcd_n - 1)
    x, y, z = math.cos(i / 20), math.sin(i / 20), i / 400.0
    r, g, b_col = round(255 * t), round(255 * (1 - abs(2 * t - 1))), round(255 * (1 - t))
    packed = (r << 16) | (g << 8) | b_col
    intensity = 10.0 + 90.0 * t
    struct.pack_into('<fffIf', bin_body, i * 20, x, y, z, packed, intensity)
    struct.pack_into('<f', xs, i * 4, x)
    struct.pack_into('<f', ys, i * 4, y)
    struct.pack_into('<f', zs, i * 4, z)
    struct.pack_into('<I', rgbs, i * 4, packed)
    struct.pack_into('<f', ints, i * 4, intensity)
(p/'helix-binary.pcd').write_bytes(bin_header + bytes(bin_body))

comp_header = (
    'VERSION .7\nFIELDS x y z rgb intensity\nSIZE 4 4 4 4 4\nTYPE F F F F F\n'
    f'COUNT 1 1 1 1 1\nWIDTH {pcd_n}\nHEIGHT 1\nVIEWPOINT 0 0 0 1 0 0 0\nPOINTS {pcd_n}\nDATA binary_compressed\n'
).encode('ascii')
planar = bytes(xs + ys + zs + rgbs + ints)
compressed = lzf_compress(planar)
(p/'helix-compressed.pcd').write_bytes(comp_header + struct.pack('<II', len(compressed), len(planar)) + compressed)
