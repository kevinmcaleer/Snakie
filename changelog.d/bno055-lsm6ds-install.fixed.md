- **The BNO055 and LSM6DS libraries install properly.** The BNO055 entry copied
  `bno055.py` without the `bno055_base.py` it imports, and the LSM6DS entry
  pointed at a folder with no `package.json` (a 404). They now install the
  whole BNO055 package and micropython-lib's `lsm6dsox`.
