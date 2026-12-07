// 部屋の全員の「溜め」と「放った玉」の帳簿。時刻はこの端末の時計（他人の合図は届いた時刻）。
import {BOOM_S,LAUNCH_S,MIN_HELD_S,advanceFlight,createFlight,endFlight,forceBoom,holdFlight,pressFlight,radiusOf,tugFlight} from './rules.mjs'

/** 溜めの合図が途切れてから捨てるまで（s）。溜めている本人は 4 秒ごとに合図をくり返す。 */
export const STALE_CHARGE_S=10
/** 構えを解いてから記録を消すまで（s）。 */
export const AFTER_S=1.2
/** 不発の煙の長さ（s）。 */
export const FIZZLE_S=.8

/**
 * Act：1 人の今の技（溜め → 放つ → 押す → 爆発）。
 * {userId, startedAt, heardAt, releasedAt, held, cancelledAt, ball, pressOn, pressAt（押しこみを始めた/やめた時刻）, endAt}
 */
export function createGiantBook(){
 /** @type {Map<string,any>} */
 const acts=new Map()
 /** 放った玉（爆発が消えるまで残す）。 @type {any[]} */
 let balls=[]
 const api={
  get:id=>acts.get(id),
  acts:()=>acts.values(),
  balls:()=>balls,
  /** 溜め始め（ago：もう溜めていた秒。途中から聞いた人向け）。 */
  start(userId,now,ago=0){
   const a=acts.get(userId)
   // 溜めの合図のくり返し：同じ溜めなら届いた時刻だけ更新
   if(a&&a.releasedAt==null&&a.cancelledAt==null){a.heardAt=now;return a}
   const act={userId,startedAt:now-Math.max(0,ago),heardAt:now,releasedAt:null,held:0,cancelledAt:null,ball:null,pressOn:false,pressAt:-Infinity,endAt:Infinity,fizzleAt:null}
   acts.set(userId,act);return act
  },
  /**
   * 放つ。held は本人が溜めた秒（送られてくる）、origin は玉の中心、target はぶつかるときの玉の中心、hit は爆発の位置。
   * 溜めの合図を聞いていなかった人は、ここで溜めを作る。
   */
  fire(userId,now,{held,origin,target,k,e,hit,groundY}){
   let a=acts.get(userId)
   if(!a||a.releasedAt!=null||a.cancelledAt!=null)a=api.start(userId,now,held)
   a.releasedAt=now;a.held=held
   const radius=radiusOf(held)
   a.ball=createFlight({origin,target,k,e,hit,radius,groundY,t0:now+LAUNCH_S})
   a.ball.userId=userId
   balls.push(a.ball)
   return a
  },
  /** 押しこむ（on：押している間くり返し届く）／やめる（off）。その人の、まだ爆発していない玉に効く。 */
  press(userId,now,on){
   const a=acts.get(userId),b=a?.ball
   if(!b||b.boomAt!=null)return false
   advanceFlight(b,now)
   if(!pressFlight(b,now,on))return false
   if(a.pressOn!==!!on){a.pressOn=!!on;a.pressAt=now}
   return true
  },
  /** 撃った本人が決めた爆発の位置（他人の画面を寄せる）。 */
  boom(userId,now,pos){
   const a=acts.get(userId),b=a?.ball??[...balls].reverse().find(x=>x.userId===userId&&(x.boomAt==null||now-x.boomAt<1))
   if(!b)return false
   advanceFlight(b,now)
   if(b.boomAt==null)forceBoom(b,now,pos)
   else b.boomPos=[...pos]
   return true
  },
  /** 光線に止められた／放された（C1）。その人の、まだ爆発していない玉に効く。 */
  hold(userId,now,on,info){
   const b=acts.get(userId)?.ball
   if(!b||b.boomAt!=null)return false
   advanceFlight(b,now)
   return holdFlight(b,now,on,info)
  },
  /** 押し合いの決着（C3、持ち主が決めた）。 */
  end(userId,now,info){
   const b=acts.get(userId)?.ball
   if(!b||b.boomAt!=null)return false
   advanceFlight(b,now)
   return endFlight(b,now,info)
  },
  /** 押し合いの最中の玉の中心（持ち主から届いた）。 */
  tug(userId,now,pos){
   const b=acts.get(userId)?.ball
   if(!b||b.boomAt!=null)return false
   advanceFlight(b,now)
   tugFlight(b,pos)
   return b.held
  },
  /** 取り消し（短すぎる・持つのをやめた・退室）。 */
  cancel(userId,now){
   const a=acts.get(userId)
   if(!a||a.releasedAt!=null||a.cancelledAt!=null)return false
   a.cancelledAt=now;a.fizzleAt=now;a.endAt=now+AFTER_S
   return true
  },
  /**
   * 毎フレーム：玉を進め、終わった記録を消す。消えた人の id を返す（ポーズを外すため）。
   * isPresent(userId) が false の人は、溜めを取り消す（玉は残す）。
   */
  tick(now,isPresent){
   for(const b of balls)advanceFlight(b,now)
   // 押しこみの合図が途切れた・玉が爆発した人は、押す構えを解く
   for(const a of acts.values())if(a.pressOn&&(!a.ball||a.ball.boomAt!=null||!a.ball.pressing&&now-a.pressAt>.1)){a.pressOn=false;a.pressAt=now}
   balls=balls.filter(b=>b.boomAt==null||now-b.boomAt<BOOM_S)
   const gone=[]
   for(const [id,a] of acts){
    if(a.releasedAt==null&&a.cancelledAt==null){
     if(!isPresent(id)||now-a.heardAt>STALE_CHARGE_S)api.cancel(id,now)
    }
    if(a.ball&&a.ball.boomAt!=null&&a.endAt===Infinity)a.endAt=a.ball.boomAt+AFTER_S
    if(now>a.endAt){acts.delete(id);gone.push(id)}
   }
   return gone
  },
  /** 本人の今の状態：'idle' | 'charging' | 'flying'（玉がまだ爆発していない）。 */
  stateOf(userId){
   const a=acts.get(userId)
   if(!a||a.cancelledAt!=null)return 'idle'
   if(a.releasedAt==null)return 'charging'
   if(a.ball&&a.ball.boomAt==null)return 'flying'
   return 'idle'
  },
  MIN_HELD_S,
 }
 return api
}
