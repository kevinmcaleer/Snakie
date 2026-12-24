## Connect with a joint 🔩

You've built two parts. Now let's link them with a **joint** so one can move against the other, like an elbow bending or a drawer sliding out.

A joint always connects a **parent** part (stays put) to a **child** part (the one that moves). Picking the right joint type decides *how* it moves.

- **Hinge** turns between two angles, like an elbow or a door. (URDF calls it *revolute*.)
- **Wheel** turns all the way round. (*Continuous*.)
- **Slider** glides in a straight line, like a lift or a drawer. (*Prismatic*.)
- **Fixed** is held solid, with no movement. Handy for a cover or a camera mount.

### Try it

1. Open the **Robot View** and find the **build panel** on the left.
2. Click **Join**, then click a point on the part that moves, then the point it is joined to. The faces snap together.
3. The joint opens on the right. Under **How it moves**, choose **Hinge** (or **Slider** for a slide).
4. Press **Try it** and watch your part move!
5. Press **Done** to keep the joint.

### Now you

Set **joint limits** so it can't go too far. Put `-45` in **From** and `45` in **To**, then press **Try it** again and watch it stop at the edges.

> The parent holds still, the child does the moving. Got them the wrong way round? Press **Swap round**.
