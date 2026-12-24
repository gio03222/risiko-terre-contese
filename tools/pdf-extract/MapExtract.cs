using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Drawing;
using System.Drawing.Drawing2D;

public class PPath {
    public int Index;
    public string Op;
    public double[] Fill;
    public double[] Stroke;
    public string Dash;
    public double LineWidth;
    public List<List<double[]>> Subs = new List<List<double[]>>();
    public string D; // svg path data
}

public class PLabel {
    public string Text;
    public double X, Y, Size;
    public double[] Fill;
}

public class Terr {
    public string Name;
    public PPath P;
    public double MinX, MinY, MaxX, MaxY;
    public double Cx, Cy, Area;
    public List<PLabel> Labels = new List<PLabel>();
}

public static class MapExtract {
    static CultureInfo IC = CultureInfo.InvariantCulture;
    public static List<PPath> Paths = new List<PPath>();
    public static List<PLabel> Labels = new List<PLabel>();

    static string F(double v) { return Math.Round(v, 2).ToString(IC); }
    static string Col(double[] c) { if (c == null) return "none"; return string.Format("#{0:x2}{1:x2}{2:x2}", (int)Math.Round(c[0]*255), (int)Math.Round(c[1]*255), (int)Math.Round(c[2]*255)); }

    public static void Parse(string content) {
        var toks = new List<string>();
        int i = 0; int n = content.Length;
        while (i < n) {
            char ch = content[i];
            if (char.IsWhiteSpace(ch)) { i++; continue; }
            if (ch == '(') {
                var sb = new StringBuilder(); int depth = 1; i++;
                while (i < n && depth > 0) {
                    char c = content[i];
                    if (c == '\\') {
                        char nx = content[i+1];
                        if (nx >= '0' && nx <= '7') {
                            int j = i+1; string oct = "";
                            while (j < n && oct.Length < 3 && content[j] >= '0' && content[j] <= '7') { oct += content[j]; j++; }
                            sb.Append((char)Convert.ToInt32(oct, 8)); i = j; continue;
                        }
                        sb.Append(nx); i += 2; continue;
                    }
                    if (c == '(') depth++;
                    if (c == ')') { depth--; if (depth == 0) { i++; break; } }
                    sb.Append(c); i++;
                }
                toks.Add("(" + sb.ToString()); continue;
            }
            if (ch == '[' || ch == ']') { toks.Add(ch.ToString()); i++; continue; }
            int st = i;
            while (i < n && !char.IsWhiteSpace(content[i]) && content[i] != '[' && content[i] != ']' && content[i] != '(' ) i++;
            toks.Add(content.Substring(st, i - st));
        }

        var stack = new List<string>();
        double[] fill = {0,0,0}; double[] stroke = {0,0,0}; string dash = "[]"; double lw = 1;
        var gs = new Stack<object[]>();
        List<List<double[]>> subs = new List<List<double[]>>(); List<double[]> cur = null;
        var dsb = new StringBuilder();
        // text state
        double tmA = 1, tmD = 1, tmE = 0, tmF = 0; double lmE = 0, lmF = 0; double[] textFill = null;
        bool inArray = false; var arr = new List<string>();
        int idx = 0;
        foreach (var t in toks) {
            if (t == "[") { inArray = true; arr.Clear(); continue; }
            if (t == "]") { inArray = false; stack.Add("[" + string.Join("\u0001", arr) + "]"); continue; }
            if (inArray) { arr.Add(t); continue; }
            double dummy;
            if (t.StartsWith("(") || t.StartsWith("/") || double.TryParse(t, NumberStyles.Float, IC, out dummy)) { stack.Add(t); continue; }
            Func<int, double> num = k => double.Parse(stack[stack.Count - k], IC);
            switch (t) {
                case "q": gs.Push(new object[]{ fill, stroke, dash, lw }); break;
                case "Q": { var o = gs.Pop(); fill = (double[])o[0]; stroke = (double[])o[1]; dash = (string)o[2]; lw = (double)o[3]; } break;
                case "rg": fill = new double[]{ num(3), num(2), num(1) }; break;
                case "RG": stroke = new double[]{ num(3), num(2), num(1) }; break;
                case "w": lw = num(1); break;
                case "d": dash = stack[stack.Count - 2].Replace('\u0001', ' '); break;
                case "m": cur = new List<double[]>(); subs.Add(cur); cur.Add(new double[]{ num(2), num(1) }); dsb.Append("M" + F(num(2)) + " " + F(num(1))); break;
                case "l": cur.Add(new double[]{ num(2), num(1) }); dsb.Append("L" + F(num(2)) + " " + F(num(1))); break;
                case "c": cur.Add(new double[]{ num(2), num(1) }); dsb.Append("C" + F(num(6)) + " " + F(num(5)) + " " + F(num(4)) + " " + F(num(3)) + " " + F(num(2)) + " " + F(num(1))); break;
                case "h": dsb.Append("Z"); break;
                case "re": { double x = num(4), y = num(3), w = num(2), hh = num(1); cur = new List<double[]>(); subs.Add(cur); cur.Add(new double[]{x,y}); cur.Add(new double[]{x+w,y}); cur.Add(new double[]{x+w,y+hh}); cur.Add(new double[]{x,y+hh}); dsb.Append("M"+F(x)+" "+F(y)+"h"+F(w)+"v"+F(hh)+"h"+F(-w)+"Z"); } break;
                case "f": case "f*": case "B": case "B*": case "S": case "n": {
                    var p = new PPath(); p.Index = idx++; p.Op = t; p.Fill = fill; p.Stroke = stroke; p.Dash = dash; p.LineWidth = lw; p.Subs = subs; p.D = dsb.ToString();
                    Paths.Add(p); subs = new List<List<double[]>>(); cur = null; dsb.Clear();
                } break;
                case "BT": textFill = fill; break;
                case "Tm": tmA = num(6); tmD = num(3); tmE = num(2); tmF = num(1); lmE = tmE; lmF = tmF; break;
                case "Td": lmE = lmE + num(2) * tmA; lmF = lmF + num(1) * tmD; break;
                case "Tj": case "TJ": {
                    string s = stack[stack.Count - 1];
                    string text;
                    if (s.StartsWith("[")) {
                        // crude: extract strings from array tokens
                        var parts = new List<string>();
                        foreach (var a in s.Substring(1, s.Length - 2).Split('\u0001')) { if (a.StartsWith("(")) parts.Add(a.Substring(1)); else { double kv; if (double.TryParse(a, NumberStyles.Float, IC, out kv) && kv < -1000) parts.Add("  |  "); } }
                        text = string.Join("", parts);
                    } else text = s.Substring(1);
                    var L = new PLabel(); L.Text = text; L.X = lmE; L.Y = lmF; L.Size = Math.Abs(tmA); L.Fill = fill;
                    Labels.Add(L);
                } break;
                default: break;
            }
            stack.Clear();
        }
    }

    // fix: array tokens containing strings with spaces are split by the crude tokenizer; handled by joining in Tj
    public static double SegDist(double px, double py, double ax, double ay, double bx, double by) {
        double dx = bx - ax, dy = by - ay; double l2 = dx*dx + dy*dy;
        double tt = l2 == 0 ? 0 : ((px-ax)*dx + (py-ay)*dy) / l2; if (tt < 0) tt = 0; if (tt > 1) tt = 1;
        double qx = ax + tt*dx - px, qy = ay + tt*dy - py; return Math.Sqrt(qx*qx + qy*qy);
    }
    public static bool Inside(Terr T, double x, double y) {
        bool ins = false;
        foreach (var s in T.P.Subs) {
            for (int i = 0, j = s.Count - 1; i < s.Count; j = i++) {
                double xi = s[i][0], yi = s[i][1], xj = s[j][0], yj = s[j][1];
                if (((yi > y) != (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) ins = !ins;
            }
        }
        return ins;
    }
    public static double Dist(Terr T, double x, double y) {
        if (Inside(T, x, y)) return 0;
        double best = 1e18;
        foreach (var s in T.P.Subs) for (int i = 0; i < s.Count; i++) { var a = s[i]; var b = s[(i+1) % s.Count]; double d = SegDist(x, y, a[0], a[1], b[0], b[1]); if (d < best) best = d; }
        return best;
    }

    public static List<Terr> Terrs = new List<Terr>();
    public static List<Terr[]> LandPairs = new List<Terr[]>();

    public static string Run(string contentPath, string outDir) {
        var sbOut = new StringBuilder();
        string content = File.ReadAllText(contentPath, Encoding.GetEncoding(28591));
        Parse(content);
        sbOut.AppendLine("paths: " + Paths.Count + " labels: " + Labels.Count);
        foreach (var p in Paths) {
            bool isTerr = (p.Op == "B*" || p.Op == "B") && p.Fill != null && !(p.Fill[0] == 1 && p.Fill[1] == 1 && p.Fill[2] == 1) && Col(p.Stroke) == "#0c2f38" && p.Subs.Count > 0;
            if (!isTerr) continue;
            double minx = 1e9, miny = 1e9, maxx = -1e9, maxy = -1e9;
            foreach (var s in p.Subs) foreach (var pt in s) { minx = Math.Min(minx, pt[0]); miny = Math.Min(miny, pt[1]); maxx = Math.Max(maxx, pt[0]); maxy = Math.Max(maxy, pt[1]); }
            if (miny > 1040) continue; // legend
            if (Col(p.Fill) == "#7da3aa") continue; // grey non-playable islands
            var T = new Terr(); T.P = p; T.MinX = minx; T.MinY = miny; T.MaxX = maxx; T.MaxY = maxy;
            // area-weighted centroid of largest subpath
            double bestA = 0; double tcx = 0, tcy = 0, totA = 0;
            foreach (var s in p.Subs) {
                double a = 0, cx = 0, cy = 0;
                for (int i = 0; i < s.Count; i++) { var p0 = s[i]; var p1 = s[(i+1) % s.Count]; double cr = p0[0]*p1[1] - p1[0]*p0[1]; a += cr; cx += (p0[0]+p1[0])*cr; cy += (p0[1]+p1[1])*cr; }
                a /= 2; totA += Math.Abs(a);
                if (Math.Abs(a) > bestA && a != 0) { bestA = Math.Abs(a); tcx = cx / (6*a); tcy = cy / (6*a); }
            }
            T.Cx = tcx; T.Cy = tcy; T.Area = totA;
            Terrs.Add(T);
        }
        sbOut.AppendLine("territory polygons: " + Terrs.Count);
        // merge multi-line labels: group labels whose positions are within 1.3 line-heights vertically and close horizontally
        var merged = new List<PLabel>();
        var used = new bool[Labels.Count];
        for (int i = 0; i < Labels.Count; i++) {
            if (used[i]) continue; var L = Labels[i]; used[i] = true;
            var M = new PLabel(); M.Text = L.Text; M.X = L.X; M.Y = L.Y; M.Size = L.Size; M.Fill = L.Fill;
            if (i + 1 < Labels.Count && !used[i+1]) {
                var N = Labels[i+1];
                if (Math.Abs(N.Y - L.Y - L.Size * 1.02) < 1.5 && Math.Abs(N.X - L.X) < L.Size * 2.5 && !L.Text.Contains("|")) { M.Text = L.Text + " " + N.Text; used[i+1] = true; }
            }
            merged.Add(M);
        }
        // split "Alberta | Ontario"
        var final = new List<PLabel>();
        foreach (var M in merged) {
            if (M.Text.Contains("|")) {
                var parts = M.Text.Split('|');
                var a = new PLabel(); a.Text = parts[0].Trim(); a.X = M.X; a.Y = M.Y; a.Size = M.Size; a.Fill = M.Fill; final.Add(a);
                var b = new PLabel(); b.Text = parts[1].Trim(); b.X = M.X + M.Size * (0.45 * parts[0].Trim().Length + 3.063); b.Y = M.Y; b.Size = M.Size; b.Fill = M.Fill; final.Add(b);
            } else final.Add(M);
        }
        // assign labels to territories by approx label center
        foreach (var L in final) {
            if (L.Y > 1040) continue;
            double lx = L.X + L.Size * 0.25 * L.Text.Length * 0.9 / (L.Text.Contains(" ") ? 2 : 1);
            double ly = L.Y - L.Size * 0.3;
            Terr best = null; double bd = 1e18;
            foreach (var T in Terrs) { double d = Dist(T, lx, ly); if (d < bd) { bd = d; best = T; } }
            best.Labels.Add(L);
            sbOut.AppendLine(string.Format("label '{0}' at ({1},{2}) fill={3} -> terr color {4} dist={5}", L.Text, F(lx), F(ly), Col(L.Fill), Col(best.P.Fill), F(bd)));
        }
        foreach (var T in Terrs) {
            if (T.Labels.Count == 1) T.Name = T.Labels[0].Text;
            else T.Name = "??" + string.Join("/", T.Labels.Select(x => x.Text));
        }
        // land adjacency
        sbOut.AppendLine("=== LAND ADJACENCY (shared vertices, shared length) ===");
        double eps = 0.8;
        var land = new List<string>();
        for (int a = 0; a < Terrs.Count; a++) for (int b = a + 1; b < Terrs.Count; b++) {
            var A = Terrs[a]; var B = Terrs[b];
            if (A.MaxX + 2 < B.MinX || B.MaxX + 2 < A.MinX || A.MaxY + 2 < B.MinY || B.MaxY + 2 < A.MinY) continue;
            int shared = 0; double len = 0; double minGap = 1e18;
            int sharedA = 0; double lenA = 0;
            for (int dir = 0; dir < 2; dir++) {
            if (dir == 1) { sharedA = shared; lenA = len; shared = 0; len = 0; var tmp = A; A = B; B = tmp; }
            foreach (var s in A.P.Subs) {
                bool prevNear = false; double[] prev = null;
                for (int i = 0; i <= s.Count; i++) {
                    var pt = s[i % s.Count];
                    double d = 1e18;
                    foreach (var s2 in B.P.Subs) for (int k = 0; k < s2.Count; k++) { var q1 = s2[k]; var q2 = s2[(k+1) % s2.Count]; double dd = SegDist(pt[0], pt[1], q1[0], q1[1], q2[0], q2[1]); if (dd < d) d = dd; }
                    if (d < minGap) minGap = d;
                    bool near = d < eps;
                    if (near && i < s.Count) shared++;
                    if (near && prevNear && prev != null) len += Math.Sqrt((pt[0]-prev[0])*(pt[0]-prev[0]) + (pt[1]-prev[1])*(pt[1]-prev[1]));
                    prevNear = near; prev = pt;
                }
            }
            }
            { var tmp = A; A = B; B = tmp; }
            shared = Math.Max(shared, sharedA); len = Math.Max(len, lenA);
            // robust sampled overlap length (A boundary within eps of B boundary)
            double sampled = 0;
            foreach (var s in A.P.Subs) for (int i = 0; i < s.Count; i++) {
                var p0 = s[i]; var p1 = s[(i+1) % s.Count];
                double segL = Math.Sqrt((p1[0]-p0[0])*(p1[0]-p0[0]) + (p1[1]-p0[1])*(p1[1]-p0[1]));
                int ns = Math.Max(1, (int)Math.Ceiling(segL / 0.5));
                for (int k = 0; k < ns; k++) {
                    double tt = (k + 0.5) / ns; double px = p0[0] + (p1[0]-p0[0])*tt, py = p0[1] + (p1[1]-p0[1])*tt;
                    if (px < B.MinX - 1 || px > B.MaxX + 1 || py < B.MinY - 1 || py > B.MaxY + 1) continue;
                    double d = 1e18;
                    foreach (var s2 in B.P.Subs) for (int q = 0; q < s2.Count && d >= eps; q++) { var q1 = s2[q]; var q2 = s2[(q+1) % s2.Count]; double dd = SegDist(px, py, q1[0], q1[1], q2[0], q2[1]); if (dd < d) d = dd; }
                    if (d < eps) sampled += segL / ns;
                }
            }
            len = sampled;
            if (shared > 0 || minGap < 6) {
                sbOut.AppendLine(string.Format("{0} <-> {1}: sharedVerts={2} sharedLen={3} minGap={4}", A.Name, B.Name, shared, F(len), F(minGap)));
                if (len > 2) { land.Add(A.Name + "|" + B.Name + "|" + F(len)); LandPairs.Add(new Terr[]{A, B}); }
            }
        }
        // sea lines
        sbOut.AppendLine("=== SEA LINES ===");
        var sea = new List<string>();
        foreach (var p in Paths) {
            if (p.Op != "S" || !p.Dash.StartsWith("[0.28")) continue;
            var s = p.Subs[0]; var a = s[0]; var b = s[s.Count - 1];
            if (a[1] > 1040) continue;
            Func<double[], string> near = pt => {
                var ordered = Terrs.Select(T => new { T, d = Dist(T, pt[0], pt[1]) }).OrderBy(x => x.d).Take(2).ToList();
                return ordered[0].T.Name + " (d=" + F(ordered[0].d) + "; 2nd " + ordered[1].T.Name + " d=" + F(ordered[1].d) + ")";
            };
            Func<double[], string> nearName = pt => Terrs.OrderBy(T => Dist(T, pt[0], pt[1])).First().Name;
            sbOut.AppendLine(string.Format("({0},{1})->({2},{3}): {4}  ==>  {5}", F(a[0]), F(a[1]), F(b[0]), F(b[1]), near(a), (b[0] <= 0.01 || b[0] >= 1683) ? "MAP EDGE" : near(b)));
            sea.Add(F(a[0]) + "," + F(a[1]) + "," + F(b[0]) + "," + F(b[1]) + "|" + nearName(a) + "|" + ((b[0] <= 0.01 || b[0] >= 1683) ? "EDGE" : nearName(b)));
        }
        // JSON dump
        var js = new StringBuilder();
        js.Append("{\"viewBox\":[0,0,1683.78,1190.55],\"territories\":[");
        bool first = true;
        foreach (var T in Terrs) {
            if (!first) js.Append(","); first = false;
            js.Append("{\"name\":\"" + T.Name.Replace("\"", "'") + "\",\"color\":\"" + Col(T.P.Fill) + "\",\"cx\":" + F(T.Cx) + ",\"cy\":" + F(T.Cy) + ",\"area\":" + F(T.Area) + ",\"bbox\":[" + F(T.MinX) + "," + F(T.MinY) + "," + F(T.MaxX) + "," + F(T.MaxY) + "],\"subpaths\":" + T.P.Subs.Count + ",\"d\":\"" + T.P.D + "\"}");
        }
        js.Append("],\"land\":[");
        js.Append(string.Join(",", land.Select(x => "\"" + x + "\"")));
        js.Append("],\"sea\":[");
        js.Append(string.Join(",", sea.Select(x => "\"" + x + "\"")));
        js.Append("],\"decor\":[");
        first = true;
        foreach (var p in Paths) {
            string c = Col(p.Fill);
            bool shadow = p.Op == "f" && c == "#234a52";
            bool grey = c == "#7da3aa";
            if (!shadow && !grey) continue;
            if (!first) js.Append(","); first = false;
            js.Append("{\"kind\":\"" + (shadow ? "shadow" : "island") + "\",\"color\":\"" + c + "\",\"d\":\"" + p.D + "\"}");
        }
        js.Append("]}");
        File.WriteAllText(Path.Combine(outDir, "map_extract.json"), js.ToString(), new UTF8Encoding(false));
        return sbOut.ToString();
    }

    public static void Render(string outPng, double scale, double ox, double oy, double w, double h, bool showLinks) {
        int W = (int)(w * scale), H = (int)(h * scale);
        using (var bmp = new Bitmap(W, H))
        using (var g = Graphics.FromImage(bmp)) {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.Clear(Color.FromArgb(59, 110, 120));
            g.TranslateTransform((float)(-ox * scale), (float)(-oy * scale));
            g.ScaleTransform((float)scale, (float)scale);
            var pen = new Pen(Color.FromArgb(12, 47, 56), 1.2f);
            foreach (var p in Paths) {
                string c = Col(p.Fill);
                if (c == "#7da3aa" && (p.Op == "B")) {
                    foreach (var s in p.Subs) if (s.Count > 2) g.FillPolygon(Brushes.Gray, s.Select(pt => new PointF((float)pt[0], (float)pt[1])).ToArray());
                }
            }
            foreach (var T in Terrs) {
                var path = new GraphicsPath(FillMode.Alternate);
                foreach (var s in T.P.Subs) if (s.Count > 2) path.AddPolygon(s.Select(pt => new PointF((float)pt[0], (float)pt[1])).ToArray());
                var f = T.P.Fill;
                using (var br = new SolidBrush(Color.FromArgb((int)(f[0]*255), (int)(f[1]*255), (int)(f[2]*255)))) g.FillPath(br, path);
                g.DrawPath(pen, path);
            }
            var seaPen = new Pen(Color.White, 2f); seaPen.DashStyle = DashStyle.Dot;
            foreach (var p in Paths) {
                if (p.Op != "S" || !p.Dash.StartsWith("[0.28")) continue;
                var s = p.Subs[0]; g.DrawLine(seaPen, (float)s[0][0], (float)s[0][1], (float)s[s.Count-1][0], (float)s[s.Count-1][1]);
            }
            var font = new Font("Arial", 7f, FontStyle.Bold);
            if (showLinks) {
                var landPen = new Pen(Color.FromArgb(220, 0, 0, 0), 1.6f);
                foreach (var pr in LandPairs) g.DrawLine(landPen, (float)pr[0].Cx, (float)pr[0].Cy, (float)pr[1].Cx, (float)pr[1].Cy);
                foreach (var T in Terrs) g.FillEllipse(Brushes.Black, (float)T.Cx - 3, (float)T.Cy - 3, 6, 6);
            }
            foreach (var T in Terrs) {
                var sz = g.MeasureString(T.Name, font);
                g.FillRectangle(new SolidBrush(Color.FromArgb(200, 255, 255, 255)), (float)T.Cx - sz.Width/2, (float)T.Cy + 3, sz.Width, sz.Height);
                g.DrawString(T.Name, font, Brushes.Black, (float)T.Cx - sz.Width/2, (float)T.Cy + 3);
            }
            bmp.Save(outPng, System.Drawing.Imaging.ImageFormat.Png);
        }
    }
}
