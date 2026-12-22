import { readStagedRecord } from "./records.js";

const STATES = {
  johor: "Johor", kedah: "Kedah", kelantan: "Kelantan", melaka: "Melaka",
  "negeri-sembilan": "Negeri Sembilan", pahang: "Pahang", perak: "Perak", perlis: "Perlis",
  "pulau-pinang": "Pulau Pinang", sabah: "Sabah", sarawak: "Sarawak", selangor: "Selangor",
  terengganu: "Terengganu", "kuala-lumpur": "Kuala Lumpur", putrajaya: "Putrajaya", labuan: "Labuan"
};

export async function handleRates(request, env, cors) {
  const url = new URL(request.url);
  if (request.method !== "GET") return new Response(JSON.stringify({message:"Rate updates are not enabled on the D1 API yet."}),{status:405,headers:{...Object.fromEntries(new Headers(cors||{})),"Content-Type":"application/json"}});
  const state = String(url.searchParams.get("state")||"").trim().toLowerCase();
  if (state && !STATES[state]) return new Response(JSON.stringify({message:"Unknown state."}),{status:400,headers:{...Object.fromEntries(new Headers(cors||{})),"Content-Type":"application/json"}});
  const path = state ? "data/rates/states/"+state+".json" : "data/rates/default.json";
  try {
    const stored = await readStagedRecord(env,path);
    if (!stored) return new Response(JSON.stringify({message:"Rate set not found in D1."}),{status:404,headers:{...Object.fromEntries(new Headers(cors||{})),"Content-Type":"application/json"}});
    const rateSet = JSON.parse(stored.text);
    return new Response(JSON.stringify({rateSet,sha:stored.sha,state:state||"default",repo:"cloudflare-d1"}),{status:200,headers:{...Object.fromEntries(new Headers(cors||{})),"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
  } catch (error) {
    console.error("D1 rate read failed",error instanceof Error?error.message:String(error));
    return new Response(JSON.stringify({message:"Unable to read Rate."}),{status:502,headers:{...Object.fromEntries(new Headers(cors||{})),"Content-Type":"application/json"}});
  }
}
