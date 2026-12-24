- **Joining a part no longer breaks another part's joint.** Two parts whose names
  differed only in capitals, such as a servo called `right_foot` and a printed
  `Right_Foot`, were mixed up: joining one replaced the other's joint and left the
  first with two, so both ended up in the wrong place. A robot saved like that is
  repaired when it opens in Build: the new joint is kept, and the part that lost
  its joint waits beside the robot to be joined again.
- **A part joined to the base counts as joined.** A part that had only been placed
  was still marked "not joined" after you joined it to the base.
