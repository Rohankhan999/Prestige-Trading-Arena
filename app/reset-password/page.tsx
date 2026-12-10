"use client";

import {useState} from "react";
import Link from "next/link";
import {Alert,Button,Input,Typography} from "antd";

export default function ResetPassword(){
  const [code,setCode]=useState("");
  const [password,setPassword]=useState("");
  const [confirm,setConfirm]=useState("");
  const [error,setError]=useState("");
  const [loading,setLoading]=useState(false);
  const [done,setDone]=useState(false);

  async function submit(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();
    setError("");
    if(password!==confirm){
      setError("The passwords do not match.");
      return;
    }

    setLoading(true);
    try{
      const response=await fetch("/api/auth/reset-password",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({code,password}),
      });
      const data=await response.json();
      if(!response.ok){
        setError(data.error||"Could not reset your password.");
        return;
      }
      setCode("");
      setPassword("");
      setConfirm("");
      setDone(true);
    }catch{
      setError("Unable to connect. Please try again.");
    }finally{
      setLoading(false);
    }
  }

  return <main className="pta-login-page">
    <div className="pta-login-card">
      <Typography.Title level={2}>Reset your password</Typography.Title>
      {done ? <Alert type="success" showIcon message="Password updated. Sign in with your new password."/> : <>
        <Typography.Text className="pta-muted">Contact Prestige Admin for a one-time reset code.</Typography.Text>
        <form className="pta-login-form" onSubmit={submit}>
          <label htmlFor="reset-code">Reset code</label>
          <Input id="reset-code" autoComplete="one-time-code" spellCheck={false} value={code} onChange={event=>setCode(event.target.value)} required/>
          <label htmlFor="reset-password">New password</label>
          <Input.Password id="reset-password" autoComplete="new-password" minLength={12} value={password} onChange={event=>setPassword(event.target.value)} required/>
          <label htmlFor="reset-confirm">Confirm new password</label>
          <Input.Password id="reset-confirm" autoComplete="new-password" minLength={12} value={confirm} onChange={event=>setConfirm(event.target.value)} required/>
          {error&&<Alert type="error" showIcon message={error}/>}
          <Button type="primary" htmlType="submit" loading={loading} block>Save new password</Button>
        </form>
      </>}
      <div className="pta-login-note"><Link href="/login" className="pta-auth-link">Back to sign in</Link></div>
    </div>
  </main>;
}
