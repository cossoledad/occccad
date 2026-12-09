import {useQueryClient} from "@tanstack/react-query";
import {queryKeys} from "../../app/query-keys";
import type {DocumentView, Feature, User, Vec3} from "../../types";

export function useCommandDefaultsOwner() {
    return useQueryClient().getQueryData<{user: User}>(queryKeys.session)?.user.id;
}

function defaultsKey(user: string, name: string) {
    return `occccad.command-defaults.v1/${user}/${name}`;
}

function read(user: string | undefined, name: string): unknown {
    if (!user) return;
    try {return JSON.parse(localStorage.getItem(defaultsKey(user, name)) ?? "null");}
    catch {return undefined;}
}

function save(user: string | undefined, name: string, value: unknown) {
    if (!user) return;
    try {localStorage.setItem(defaultsKey(user, name), JSON.stringify(value));}
    catch { /* A disabled preference store cannot invalidate a committed command. */ }
}

export function isPad(feature: Feature) {
    return ["LINEAR_EXTRUDE","PAD"].includes(feature.type) && ["ADD","NEW_BODY"].includes(feature.operation ?? "ADD")
        && ["FINITE","SYMMETRIC","TWO_SIDED"].includes(feature.extent ?? "FINITE") && !feature.thinWall;
}

export function lastPadLength(user?: string) {
    const value = read(user, "pad-mm");
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

export function lastPointCoordinates(user?: string): Vec3 | undefined {
    const value = read(user, "point-mm");
    return Array.isArray(value) && value.length === 3 && value.every(Number.isFinite) ? value as Vec3 : undefined;
}

export function rememberCommittedPad(user: string | undefined, before: DocumentView, after: DocumentView, id: string) {
    const previous = !id && new Set(before.part?.features.map(f => f.id));
    const pad = after.part?.features.find(f => previous ? !previous.has(f.id) && isPad(f) : f.id === id);
    if (pad && isPad(pad) && pad.evaluationStatus !== "FAILED" && pad.evaluationStatus !== "BLOCKED" && !pad.suppressed && Number.isFinite(pad.length) && pad.length! > 0)
        save(user, "pad-mm", pad.length);
}

export function rememberCommittedPoint(user: string | undefined, before: DocumentView, after: DocumentView, id?: string) {
    const point = after.part?.datumPoints?.find(p => id ? id === p.id : !before.part?.datumPoints?.some(old => old.id === p.id));
    if (point?.construction.mode === "POINT_COORDINATES" && point.evaluationStatus !== "FAILED" && point.evaluationStatus !== "BLOCKED" && point.position.every(Number.isFinite))
        save(user, "point-mm", point.position);
}
