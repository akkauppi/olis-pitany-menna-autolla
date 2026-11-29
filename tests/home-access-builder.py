"""Run with the Python GIS environment used for scripts/prepare-home-access.py."""

import importlib.util
import unittest
from pathlib import Path

source = Path(__file__).resolve().parents[1] / "scripts/prepare-home-access.py"
spec = importlib.util.spec_from_file_location("home_access_builder", source)
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)


class EndpointRules(unittest.TestCase):
    def test_only_effective_explicit_destination_access_in_walk_direction(self):
        ordinary = {"highway": "footway", "access": "destination"}
        self.assertTrue(builder.endpoint_direction(ordinary, "forward"))
        self.assertTrue(builder.endpoint_direction(ordinary, "backward"))
        for changes in (
            {"access": "private"},
            {"foot": "no"},
            {"access": "no"},
            {"foot:conditional": "yes @ sunrise-sunset"},
            {"highway": "service"},
            {"oneway:foot": "unknown"},
            {"indoor": "yes"},
            {"area": "yes"},
        ):
            self.assertFalse(builder.endpoint_direction(ordinary | changes, "forward"))
        self.assertTrue(
            builder.endpoint_direction(
                ordinary | {"highway": "service", "foot": "destination"}, "forward"
            )
        )
        reverse_only = ordinary | {"oneway:foot": "-1"}
        self.assertFalse(builder.endpoint_direction(reverse_only, "forward"))
        self.assertTrue(builder.endpoint_direction(reverse_only, "backward"))
        self.assertFalse(
            builder.endpoint_direction(
                ordinary | {"foot:backward": "private"}, "backward"
            )
        )

    def test_driveway_assumptions_and_pedestrian_access(self):
        tags = {"highway": "service", "service": "driveway"}
        for permission in ({}, {"access": "destination"}, {"vehicle": "no"}):
            self.assertTrue(builder.driveway_direction(tags | permission, "forward"))
        for restriction in (
            {"access": "private"},
            {"foot": "no"},
            {"access": "customers"},
            {"locked": "yes"},
            {"access:forward": "no"},
            {"indoor": "yes"},
            {"service": "emergency_access"},
            {"access:conditional": "private @ night"},
            {"foot:conditional": "no @ winter"},
        ):
            self.assertFalse(builder.driveway_direction(tags | restriction, "forward"))
        self.assertFalse(
            builder.driveway_direction(tags | {"oneway:foot": "-1"}, "forward")
        )
        self.assertTrue(
            builder.driveway_direction(tags | {"oneway:foot": "-1"}, "backward")
        )

    def test_resident_service_trial_only_uses_an_explicit_destination_road_and_preserves_restrictions(self):
        road = {"highway": "service", "access": "destination"}
        self.assertFalse(builder.driveway_direction(road, "forward"))
        self.assertTrue(builder.driveway_direction(road, "forward", resident_service_roads=True))
        for changes in (
            {"access": "no"}, {"access": "private"}, {"service": "emergency_access"},
            {"foot": "customers"}, {"foot:forward": "no"}, {"access:conditional": "private @ night"},
            {"oneway:foot": "-1"}, {"motorroad": "yes"}, {"locked": "yes"},
            {"location": "underground"}, {"highway": "living_street"},
        ):
            self.assertFalse(builder.driveway_direction(road | changes, "forward", resident_service_roads=True))

    def test_driveways_join_by_shared_nodes_respect_direction_and_stop_at_the_cap(self):
        # 0 is on the public core. Node -2 coincides with -1 but has a different OSM ID.
        points = {
            0: (0, 0),
            -1: (1000, 0),
            -2: (1000, 0),
            1: (2000, 0),
            2: (2000, 0),
            3: (300000, 0),
        }
        incoming = {
            0: [(-1, 1000, 10)],
            -1: [(1, 1000, 11), (3, 299000, 11)],
            -2: [(2, 1000, 12)],
        }
        result = builder.inferred_exits(
            incoming,
            points.__getitem__,
            [0, 1, 2, 3],
            0,
            [0, 0, 0, 0, 0],
            [],
            [],
            (0, 0),
        )
        self.assertEqual(set(result), {1})
        self.assertEqual(result[1]["ways"], [11, 10])
        self.assertEqual(result[1]["lengthMm"], 2000)
        self.assertEqual(result[1]["points"], [[2, 0], [1, 0], [0, 0]])

    def test_way_cannot_jump_a_gap_cross_another_component_or_use_an_untagged_junction(
        self,
    ):
        # An unmapped graph vertex may supply intermediate geometry. A missing/blocked vertex is a gap.
        groups = [0, 0, 1, 2]
        first, bend, last = (2, (0, 0)), (None, (0, 1000)), (0, (1000, 1000))
        exit_path = [(2, 0, 2000, [(0, 0), (0, 1000), (1000, 1000)])]
        self.assertEqual(
            list(builder.candidate_exits([first, bend, last], groups, 0)), exit_path
        )
        self.assertFalse(list(builder.candidate_exits([first, None, last], groups, 0)))
        self.assertFalse(
            list(builder.candidate_exits([first, bend, (None, last[1])], groups, 0))
        )
        other = (3, (500, 500))
        self.assertEqual(
            [p[0] for p in builder.candidate_exits([first, other, last], groups, 0)],
            [3],
        )
        self.assertFalse(
            list(
                builder.candidate_exits(
                    [first, (0, (builder.LIMIT_MM + 1, 0))], groups, 0
                )
            )
        )

    def test_local_public_route_respects_direction_and_adopts_the_shortest_mapped_exit(
        self,
    ):
        # 0 -> 1; 0 -> 2; 1 -> 3. No reverse public links. Nodes 1 and 2 have destination-only exits.
        seeds = {1: (500, 8, 100, []), 2: (750, 9, 101, [])}
        best, towards = builder.propagate(
            seeds, [0, 0, 1, 2, 3], [0, 0, 1], [300, 100, 900]
        )
        self.assertEqual(best[0], (800, 8, 100, 1))
        self.assertEqual(towards[0], 1)
        self.assertNotIn(3, best)


if __name__ == "__main__":
    unittest.main()
